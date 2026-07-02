import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import Fastify from "fastify";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { createClient } from "redis";
import {
  activeJobStatuses,
  audioStreamNames,
  createStreamEnvelope,
  mediaPolicyFromEnv,
  percentByStatus,
  type MediaPolicy
} from "@audioscratch/shared/src/contracts";
import { RedisStreamsBus, type RedisStreamsLike } from "@audioscratch/shared/src/streams";
import { ensureSchema, pool, type Queryable } from "./db";
import { RedisJobQueue } from "./queue";
import { SlidingWindowRateLimiter } from "./rate-limit";
import { authConfigFromEnv, createPrincipalResolver, type AuthConfig, type TokenVerifier } from "./auth";

const maxUploadBytesRaw = process.env.MAX_UPLOAD_BYTES ?? "52428800";
const parsedMaxUpload = Number.parseInt(maxUploadBytesRaw, 10);
const maxUploadBytes = Number.isFinite(parsedMaxUpload) && parsedMaxUpload > 0 ? parsedMaxUpload : 50 * 1024 * 1024;
const storageRoot = process.env.STORAGE_ROOT ?? "/data";
const queueName = process.env.QUEUE_NAME ?? "audio.jobs";
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379/0";
const allowedOrigins = (process.env.API_ALLOWED_ORIGINS ?? "http://localhost:3000,http://127.0.0.1:3000")
  .split(",")
  .map((o) => o.trim())
  .filter((o) => o.length > 0);

const uploadRateLimitMax = Math.max(1, Number.parseInt(process.env.UPLOAD_RATE_LIMIT_MAX ?? "5", 10) || 5);
const uploadRateLimitWindowSeconds = Math.max(1, Number.parseInt(process.env.UPLOAD_RATE_LIMIT_WINDOW_SECONDS ?? "60", 10) || 60);

export type ApiDb = Queryable & { end?(): Promise<void> };
export type ApiRedis = RedisStreamsLike & {
  connect?(): Promise<unknown>;
  quit?(): Promise<unknown>;
  ping?(): Promise<string>;
};

export type BuildServerOptions = {
  db?: ApiDb;
  redis?: ApiRedis;
  skipSchema?: boolean;
  skipStorage?: boolean;
  auth?: AuthConfig;
  verifyToken?: TokenVerifier;
  mediaPolicy?: MediaPolicy;
};

function error(code: string, message: string, statusCode: number, details: Record<string, unknown> = {}) {
  return { statusCode, body: { error: { code, message, details } } };
}

export function safeDisplayFilename(filename: string): string {
  return filename.split(/[\\/]/).at(-1) || "audio";
}

export function jobCreatedPayload(jobId: string, createdAt: Date, status = "queued") {
  return {
    job_id: jobId,
    status,
    created_at: createdAt.toISOString(),
    links: {
      status: `/v1/audio-jobs/${jobId}`,
      result: `/v1/audio-jobs/${jobId}/result`
    }
  };
}

function artifactStorageKeys(row: { id: string; storage_key?: string; metadata_json?: Record<string, unknown> | null }): string[] {
  const keys = new Set<string>();
  if (row.storage_key) keys.add(row.storage_key);
  const normalizedKey = row.metadata_json?.normalized_storage_key;
  if (typeof normalizedKey === "string" && normalizedKey.length > 0) keys.add(normalizedKey);
  keys.add(`normalized/${row.id}.wav`);
  return [...keys];
}

function owner(row: Record<string, any>) {
  return {
    subject: row.owner_subject,
    issuer: row.owner_issuer,
    username: row.owner_username,
    email: row.owner_email,
    display_name: row.owner_display_name
  };
}

function canAccessJob(principal: { subject: string; isAdmin: boolean }, row: { owner_subject?: string | null }) {
  return principal.isAdmin || row.owner_subject === principal.subject;
}

function serializeJob(row: Record<string, any>, includeOwner: boolean) {
  return {
    job_id: row.id,
    status: row.status,
    progress: {
      stage: row.status,
      percent: row.progress_percent ?? percentByStatus[row.status as keyof typeof percentByStatus] ?? 0,
      message: row.status_message ?? String(row.status).replaceAll("_", " ")
    },
    file: {
      original_filename: row.original_filename,
      size_bytes: Number(row.size_bytes),
      duration_seconds: row.duration_seconds,
      detected_format: row.detected_format,
      audio_codec: row.audio_codec
    },
    ...(includeOwner ? { owner: owner(row) } : {}),
    resume_stage: row.resume_stage ?? undefined,
    attempt_count: row.attempt_count ?? 0,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    completed_at: row.completed_at?.toISOString?.() ?? null,
    error: row.error_code ? { code: row.error_code, message: row.error_message } : null,
    links: {
      status: `/v1/audio-jobs/${row.id}`,
      result: `/v1/audio-jobs/${row.id}/result`
    }
  };
}

function modelTaskDefaults(env: Record<string, string | undefined> = process.env) {
  return {
    asr_model: env.ASR_MODEL ?? "mock-asr",
    diarization_model: env.DIARIZATION_MODEL ?? "mock-diarization"
  };
}

export async function buildServer(options: BuildServerOptions = {}) {
  const db = options.db ?? pool;
  const mediaPolicy = options.mediaPolicy ?? mediaPolicyFromEnv();
  if (!options.skipSchema) await ensureSchema(db);
  if (!options.skipStorage) await mkdir(join(storageRoot, "uploads"), { recursive: true });

  const redis = options.redis ?? createClient({ url: redisUrl });
  await redis.connect?.();
  const jobQueue = new RedisJobQueue(redis, queueName);
  const streams = new RedisStreamsBus(redis);

  const authConfig = options.auth ?? authConfigFromEnv();
  const resolvePrincipal = createPrincipalResolver(authConfig, options.verifyToken);
  const uploadRateLimiters = new Map<string, SlidingWindowRateLimiter>();
  const enforceUploadRateLimit = (subject: string): { limited: boolean; retryAfter: number } => {
    let limiter = uploadRateLimiters.get(subject);
    if (!limiter) {
      limiter = new SlidingWindowRateLimiter({
        max: uploadRateLimitMax,
        windowMs: uploadRateLimitWindowSeconds * 1000
      });
      uploadRateLimiters.set(subject, limiter);
    }
    return limiter.check();
  };

  const app = Fastify({ logger: true, bodyLimit: maxUploadBytes + 1024 * 1024 });
  await app.register(cors, { origin: allowedOrigins, methods: ["GET", "POST", "DELETE", "OPTIONS"] });
  await app.register(multipart, { limits: { fileSize: maxUploadBytes, files: 1 } });

  app.addHook("onRequest", async (request, reply) => {
    const requestId = (request.headers["x-request-id"] as string | undefined) ?? randomUUID();
    reply.header("x-request-id", requestId);
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, _request, reply) => {
    reply.log.error({ event: "request.error", message: err.message, code: err.code }, "Request failed");
    const statusCode = err.statusCode ?? 500;
    return reply.status(statusCode).send({
      error: {
        code: err.code ?? "INTERNAL_ERROR",
        message: statusCode >= 500 ? "Internal server error" : err.message
      }
    });
  });

  app.addHook("onClose", async () => {
    await redis.quit?.();
    await db.end?.();
  });

  app.get("/healthz", async (_request, reply) => {
    try {
      await db.query("select 1");
      const ping = await redis.ping?.();
      if (ping !== "PONG") throw new Error("Redis ping failed");
      return { ok: true, runtime: "typescript" };
    } catch (err) {
      reply.log.error({ event: "healthz.failed", message: (err as Error).message }, "healthz failed");
      return reply.status(503).send({ ok: false, runtime: "typescript", error: (err as Error).message });
    }
  });

  app.get("/v1/me", async (request) => {
    const principal = await resolvePrincipal(request);
    return {
      subject: principal.subject,
      issuer: principal.issuer ?? null,
      username: principal.username ?? null,
      email: principal.email ?? null,
      display_name: principal.displayName ?? null,
      roles: principal.roles,
      is_admin: principal.isAdmin
    };
  });

  app.post("/v1/audio-jobs", async (request, reply) => {
    const principal = await resolvePrincipal(request);
    const rateCheck = enforceUploadRateLimit(principal.subject);
    if (rateCheck.limited) {
      reply.header("retry-after", rateCheck.retryAfter);
      const result = error("RATE_LIMITED", `Too many uploads; limit is ${uploadRateLimitMax} per ${uploadRateLimitWindowSeconds}s.`, 429, {
        retry_after_seconds: rateCheck.retryAfter,
        limit: uploadRateLimitMax,
        window_seconds: uploadRateLimitWindowSeconds
      });
      return reply.status(result.statusCode).send(result.body);
    }
    const part = await request.file();
    if (!part) {
      request.log.warn({ event: "upload.missing_file" }, "Upload rejected: missing file");
      const result = error("FILE_MISSING", "One audio file is required.", 400);
      return reply.status(result.statusCode).send(result.body);
    }

    const jobId = randomUUID();
    const uploadPath = join(storageRoot, "uploads", `${jobId}.bin`);
    let size = 0;
    part.file.on("data", (chunk: Buffer) => {
      size += chunk.length;
    });

    try {
      await pipeline(part.file, createWriteStream(uploadPath));
    } catch (err) {
      await rm(uploadPath, { force: true });
      request.log.warn({ event: "upload.too_large", job_id: jobId, max_bytes: maxUploadBytes }, "Upload rejected while streaming");
      const result = error("FILE_TOO_LARGE", "Audio file must be 50 MiB or smaller.", 413, {
        max_bytes: maxUploadBytes
      });
      return reply.status(result.statusCode).send(result.body);
    }

    if (part.file.truncated || size > maxUploadBytes) {
      await rm(uploadPath, { force: true });
      request.log.warn({ event: "upload.too_large", job_id: jobId, size_bytes: size }, "Upload rejected after streaming");
      const result = error("FILE_TOO_LARGE", "Audio file must be 50 MiB or smaller.", 413, {
        max_bytes: maxUploadBytes
      });
      return reply.status(result.statusCode).send(result.body);
    }

    let insertedRow: { created_at: Date } | null = null;
    try {
      const inserted = await db.query(
        `
        insert into jobs (id, status, original_filename, content_type_reported, size_bytes, storage_key, owner_subject, owner_issuer, owner_username, owner_email, owner_display_name)
        values ($1, 'queued', $2, $3, $4, $5, $6, $7, $8, $9, $10)
        returning created_at
        `,
        [
          jobId,
          safeDisplayFilename(part.filename),
          part.mimetype,
          size,
          `uploads/${jobId}.bin`,
          principal.subject,
          principal.issuer ?? null,
          principal.username ?? null,
          principal.email ?? null,
          principal.displayName ?? null
        ]
      );
      insertedRow = inserted.rows[0] as { created_at: Date };
    } catch (err) {
      await rm(uploadPath, { force: true });
      request.log.error({ event: "upload.db_insert_failed", job_id: jobId, message: (err as Error).message }, "DB insert failed");
      return reply.status(500).send(error("DB_ERROR", "Failed to record audio job.", 500).body);
    }

    try {
      await jobQueue.enqueue(jobId);
    } catch (err) {
      await db.query("delete from jobs where id = $1", [jobId]);
      await rm(uploadPath, { force: true });
      request.log.error({ event: "upload.queue_failed", job_id: jobId, message: (err as Error).message }, "Queue enqueue failed");
      return reply.status(503).send(error("QUEUE_ERROR", "Failed to enqueue audio job.", 503).body);
    }

    request.log.info(
      { event: "job.queued", job_id: jobId, filename: safeDisplayFilename(part.filename), size_bytes: size, queue: queueName },
      "Audio job queued"
    );

    return reply.status(202).send(jobCreatedPayload(jobId, insertedRow.created_at));
  });

  app.get("/v1/audio-jobs/latest-active", async (request, reply) => {
    const principal = await resolvePrincipal(request);
    const ownerSubject = principal.isAdmin ? null : principal.subject;
    const result = await db.query(
      `
      select id, status, created_at from jobs
      where status = any($1::text[])
        and ($2::text is null or owner_subject = $2)
      order by created_at desc
      limit 1
      `,
      [activeJobStatuses, ownerSubject]
    );
    const row = result.rows[0];
    if (!row) {
      const notFound = error("JOB_NOT_FOUND", "No active job was found.", 404);
      return reply.status(notFound.statusCode).send(notFound.body);
    }
    return jobCreatedPayload(row.id, row.created_at, row.status);
  });

  app.get("/v1/audio-jobs/:jobId", async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const principal = await resolvePrincipal(request);
    const result = await db.query("select * from jobs where id = $1", [jobId]);
    const row = result.rows[0];
    if (!row || !canAccessJob(principal, row)) {
      const notFound = error("JOB_NOT_FOUND", "Job was not found.", 404);
      return reply.status(notFound.statusCode).send(notFound.body);
    }
    return serializeJob(row, principal.isAdmin);
  });

  app.get("/v1/audio-jobs", async (request) => {
    const principal = await resolvePrincipal(request);
    const query = request.query as { scope?: string };
    const all = principal.isAdmin && query.scope === "all";
    const ownerSubject = all ? null : principal.subject;
    const result = await db.query(
      `select * from jobs
       where ($1::text is null or owner_subject = $1)
       order by created_at desc, id desc
       limit 50`,
      [ownerSubject]
    );
    return { items: result.rows.map((row) => serializeJob(row, all)), next_cursor: null };
  });

  app.get("/v1/events", async (request) => {
    const principal = await resolvePrincipal(request);
    const query = request.query as { scope?: string };
    const all = principal.isAdmin && query.scope === "all";
    const ownerSubject = all ? null : principal.subject;
    const result = await db.query(
      `select job_events.* from job_events
       left join jobs on jobs.id = job_events.job_id
       where ($1::text is null or jobs.owner_subject = $1)
       order by job_events.created_at desc, job_events.id desc
       limit 50`,
      [ownerSubject]
    );
    return {
      items: result.rows.map((row) => ({
        id: row.id,
        job_id: row.job_id,
        severity: row.severity,
        code: row.code,
        message: row.message,
        data: row.data ?? {},
        created_at: row.created_at.toISOString()
      })),
      next_cursor: null
    };
  });

  app.post("/v1/audio-jobs/:jobId/resume", async (request, reply) => {
    const principal = await resolvePrincipal(request);
    if (!principal.isAdmin) {
      const forbidden = error("FORBIDDEN", "Only audioscratch-admin can resume jobs.", 403);
      return reply.status(forbidden.statusCode).send(forbidden.body);
    }
    const { jobId } = request.params as { jobId: string };
    const update = await db.query(
      `update jobs
       set status = 'queued', status_message = 'Queued for admin resume', updated_at = now()
       where id = $1 and status = 'failed_resumable'
       returning *`,
      [jobId]
    );
    const row = update.rows[0];
    if (!row) {
      const conflict = error("JOB_NOT_RESUMABLE", "Job is not failed_resumable.", 409);
      return reply.status(conflict.statusCode).send(conflict.body);
    }
    const stream = row.resume_stage === "validating" || row.resume_stage === "normalizing"
      ? audioStreamNames.mediaTasks
      : audioStreamNames.modelTasks;
    await streams.publish(stream, createStreamEnvelope({
      job_id: jobId,
      stage: row.resume_stage ?? "retrying",
      attempt: Number(row.attempt_count ?? 0) + 1,
      idempotency_key: `${jobId}:${row.resume_stage ?? "retrying"}:${Number(row.attempt_count ?? 0) + 1}`,
      payload: stream === audioStreamNames.mediaTasks
        ? { type: "media.extract_wav", input_storage_key: row.storage_key, policy: mediaPolicy }
        : { type: "model.asr_diarize", normalized_storage_key: row.normalized_storage_key ?? `normalized/${jobId}.wav`, ...modelTaskDefaults() }
    }));
    return reply.status(202).send({ job_id: jobId, status: "queued", resumed_from: row.resume_stage });
  });

  app.get("/v1/audio-jobs/:jobId/result", async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const principal = await resolvePrincipal(request);
    const result = await db.query("select * from jobs where id = $1", [jobId]);
    const row = result.rows[0];
    if (!row || !canAccessJob(principal, row)) {
      const notFound = error("JOB_NOT_FOUND", "Job was not found.", 404);
      return reply.status(notFound.statusCode).send(notFound.body);
    }
    if (row.status !== "completed") {
      const conflict = error("JOB_NOT_COMPLETE", "Job is not complete yet.", 409);
      return reply.status(conflict.statusCode).send(conflict.body);
    }
    return {
      job_id: row.id,
      status: "completed",
      summary: row.summary_json,
      transcript: row.transcript_json,
      metadata: row.metadata_json
    };
  });

  app.delete("/v1/audio-jobs/:jobId", async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const principal = await resolvePrincipal(request);
    const result = await db.query("select id, status, storage_key, metadata_json, owner_subject from jobs where id = $1", [jobId]);
    const row = result.rows[0];
    if (!row || !canAccessJob(principal, row)) {
      const notFound = error("JOB_NOT_FOUND", "Job was not found.", 404);
      return reply.status(notFound.statusCode).send(notFound.body);
    }
    const cancellable = new Set([...activeJobStatuses]);
    if (cancellable.has(row.status)) {
      const cancelled = await db.query(
        "update jobs set status = 'cancelled', status_message = 'Cancelled by user', progress_percent = 100, updated_at = now() where id = $1 and status = any($2::text[])",
        [jobId, [...cancellable]]
      );
      if (cancelled.rowCount === 0) {
        const conflict = error("JOB_STATE_CHANGED", "Job state changed before it could be cancelled.", 409);
        return reply.status(conflict.statusCode).send(conflict.body);
      }
      await jobQueue.remove(jobId);
      request.log.info({ event: "job.cancelled", job_id: jobId }, "Job cancelled by user");
      return { job_id: jobId, status: "cancelled" };
    }
    if (row.status === "completed" || row.status === "rejected" || row.status === "failed") {
      await db.query("delete from jobs where id = $1", [jobId]);
      for (const storageKey of artifactStorageKeys(row)) {
        try {
          await rm(join(storageRoot, storageKey), { force: true });
        } catch (err) {
          request.log.warn({ event: "delete.file_remove_failed", job_id: jobId, storage_key: storageKey, message: (err as Error).message }, "Failed to remove storage key");
        }
      }
      request.log.info({ event: "job.deleted", job_id: jobId }, "Job deleted");
      return { job_id: jobId, status: "deleted" };
    }
    const conflict = error("JOB_NOT_CANCELLABLE", "Cannot cancel or delete job in current state.", 409);
    return reply.status(conflict.statusCode).send(conflict.body);
  });

  return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = await buildServer();
  await server.listen({ host: "0.0.0.0", port: 8000 });
}
