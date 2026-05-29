import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import Fastify from "fastify";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { createClient } from "redis";
import { ensureSchema, pool } from "./db.js";
import { RedisJobQueue } from "./queue.js";

const maxUploadBytes = Number(process.env.MAX_UPLOAD_BYTES ?? 50 * 1024 * 1024);
const storageRoot = process.env.STORAGE_ROOT ?? "/data";
const queueName = process.env.QUEUE_NAME ?? "audio-jobs";
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379/0";
const activeJobStatuses = ["queued", "validating", "normalizing", "transcribing", "diarizing", "aligning", "summarizing"];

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

export async function buildServer() {
  await ensureSchema();
  await mkdir(join(storageRoot, "uploads"), { recursive: true });

  const redis = createClient({ url: redisUrl });
  await redis.connect();
  const jobQueue = new RedisJobQueue(redis, queueName);

  const app = Fastify({ logger: true, bodyLimit: maxUploadBytes + 1024 * 1024 });
  await app.register(cors, { origin: true });
  await app.register(multipart, { limits: { fileSize: maxUploadBytes, files: 1 } });

  app.addHook("onClose", async () => {
    await redis.quit();
    await pool.end();
  });

  app.get("/healthz", async () => ({ ok: true, runtime: "typescript" }));

  app.post("/v1/audio-jobs", async (request, reply) => {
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

    const inserted = await pool.query(
      `
      insert into jobs (id, status, original_filename, content_type_reported, size_bytes, storage_key)
      values ($1, 'queued', $2, $3, $4, $5)
      returning created_at
      `,
      [jobId, safeDisplayFilename(part.filename), part.mimetype, size, `uploads/${jobId}.bin`]
    );
    await jobQueue.enqueue(jobId);
    request.log.info(
      { event: "job.queued", job_id: jobId, filename: safeDisplayFilename(part.filename), size_bytes: size, queue: queueName },
      "Audio job queued"
    );

    return reply.status(202).send(jobCreatedPayload(jobId, inserted.rows[0].created_at));
  });

  app.get("/v1/audio-jobs/latest-active", async (request, reply) => {
    const result = await pool.query(
      `
      select id, status, created_at from jobs
      where status = any($1::text[])
      order by created_at desc
      limit 1
      `,
      [activeJobStatuses]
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
    const result = await pool.query("select * from jobs where id = $1", [jobId]);
    const row = result.rows[0];
    if (!row) {
      const notFound = error("JOB_NOT_FOUND", "Job was not found.", 404);
      return reply.status(notFound.statusCode).send(notFound.body);
    }
    const percentByStatus: Record<string, number> = {
      queued: 5,
      validating: 10,
      normalizing: 25,
      transcribing: 45,
      diarizing: 60,
      aligning: 70,
      summarizing: 85,
      completed: 100,
      rejected: 100,
      failed: 100,
      cancelled: 100
    };
    return {
      job_id: row.id,
      status: row.status,
      progress: {
        stage: row.status,
        percent: row.progress_percent ?? percentByStatus[row.status] ?? 0,
        message: row.status_message ?? String(row.status).replaceAll("_", " ")
      },
      file: {
        original_filename: row.original_filename,
        size_bytes: Number(row.size_bytes),
        duration_seconds: row.duration_seconds,
        detected_format: row.detected_format,
        audio_codec: row.audio_codec
      },
      created_at: row.created_at.toISOString(),
      updated_at: row.updated_at.toISOString(),
      error: row.error_code ? { code: row.error_code, message: row.error_message } : null
    };
  });

  app.get("/v1/audio-jobs/:jobId/result", async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const result = await pool.query("select * from jobs where id = $1", [jobId]);
    const row = result.rows[0];
    if (!row) {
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
    const result = await pool.query("select id, status, storage_key, metadata_json from jobs where id = $1", [jobId]);
    const row = result.rows[0];
    if (!row) {
      const notFound = error("JOB_NOT_FOUND", "Job was not found.", 404);
      return reply.status(notFound.statusCode).send(notFound.body);
    }
    const cancellable = new Set(["queued", "validating", "normalizing", "transcribing", "diarizing", "aligning", "summarizing"]);
    if (cancellable.has(row.status)) {
      const cancelled = await pool.query(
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
      await pool.query("delete from jobs where id = $1", [jobId]);
      for (const storageKey of artifactStorageKeys(row)) {
        await rm(join(storageRoot, storageKey), { force: true });
      }
      request.log.info({ event: "job.deleted", job_id: jobId }, "Job deleted");
      return { job_id: jobId, status: "deleted" };
    }
    const conflict = error("JOB_NOT_FOUND", "Cannot cancel or delete job in current state.", 409);
    return reply.status(conflict.statusCode).send(conflict.body);
  });

  return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = await buildServer();
  await server.listen({ host: "0.0.0.0", port: 8000 });
}
