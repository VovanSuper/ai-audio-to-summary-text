import { createClient } from "redis";
import { ensureSchema, pool } from "./db.js";
import { processAudio } from "./pipeline.js";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379/0";
const queueName = process.env.QUEUE_NAME ?? "audio-jobs";

function log(event: string, data: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), service: "worker-ts", event, ...data }));
}

async function setStatus(jobId: string, status: string, message?: string, progressPercent?: number): Promise<void> {
  log("job.status", { job_id: jobId, status, message, progress_percent: progressPercent });
  const result = await pool.query(
    "update jobs set status = $2, status_message = $3, progress_percent = coalesce($4, progress_percent), updated_at = now() where id = $1 and status <> 'cancelled'",
    [jobId, status, message ?? null, progressPercent ?? null]
  );
  if (result.rowCount === 0) throw new Error("JOB_CANCELLED");
}

async function reportMediaInfo(jobId: string, metadata: Record<string, unknown>): Promise<void> {
  const result = await pool.query(
    `update jobs set
      content_type_detected = $2,
      duration_seconds = $3,
      detected_format = $4,
      audio_codec = $5,
      metadata_json = metadata_json || $6::jsonb,
      updated_at = now()
    where id = $1 and status <> 'cancelled'`,
    [
      jobId,
      metadata.content_type_detected as string,
      metadata.audio_duration_seconds as number,
      metadata.detected_format as string,
      metadata.audio_codec as string,
      JSON.stringify(metadata)
    ]
  );
  if (result.rowCount === 0) throw new Error("JOB_CANCELLED");
}

async function markRejected(jobId: string, code: string): Promise<void> {
  const messages: Record<string, string> = {
    UNSUPPORTED_MEDIA_TYPE: "Unsupported or invalid audio container.",
    NOT_AUDIO: "File does not contain a valid audio stream.",
    AUDIO_DURATION_TOO_LONG: "Audio duration exceeds the 2 hour limit."
  };
  const result = await pool.query(
    "update jobs set status = 'rejected', status_message = $3, progress_percent = 100, error_code = $2, error_message = $3, updated_at = now() where id = $1 and status <> 'cancelled'",
    [jobId, code, messages[code] ?? "Audio file was rejected."]
  );
  if (result.rowCount === 0) {
    log("job.rejection_skipped_cancelled", { job_id: jobId, code });
    return;
  }
  log("job.rejected", { job_id: jobId, code });
}

async function markFailed(jobId: string, message: string): Promise<void> {
  const result = await pool.query(
    "update jobs set status = 'failed', status_message = $2, progress_percent = 100, error_code = 'INTERNAL_ERROR', error_message = $2, updated_at = now() where id = $1 and status <> 'cancelled'",
    [jobId, message.slice(0, 1000)]
  );
  if (result.rowCount === 0) {
    log("job.failure_skipped_cancelled", { job_id: jobId, message: message.slice(0, 1000) });
    return;
  }
  log("job.failed", { job_id: jobId, message: message.slice(0, 1000) });
}

const REJECTION_ERRORS = new Set(["UNSUPPORTED_MEDIA_TYPE", "NOT_AUDIO", "AUDIO_DURATION_TOO_LONG"]);

async function handleJob(jobId: string): Promise<void> {
  const result = await pool.query("select * from jobs where id = $1", [jobId]);
  const row = result.rows[0];
  if (!row) {
    log("job.missing", { job_id: jobId });
    return;
  }
  if (row.status === "cancelled") {
    log("job.skipped_cancelled", { job_id: jobId });
    return;
  }
  try {
    log("job.started", { job_id: jobId, storage_key: row.storage_key });

    const stageReporter = async (stage: string, message: string, progressPercent?: number) => {
      await setStatus(jobId, stage, message, progressPercent);
    };

    const mediaReporter = async (metadata: Record<string, unknown>) => {
      await reportMediaInfo(jobId, metadata);
    };

    const { metadata, transcript, summary } = await processAudio(row.storage_key, stageReporter, mediaReporter);
    const completed = await pool.query(
      `update jobs
      set status = 'completed',
          status_message = 'Processing completed',
          progress_percent = 100,
          content_type_detected = $2,
          duration_seconds = $3,
          detected_format = $4,
          audio_codec = $5,
          transcript_json = $6::jsonb,
          summary_json = $7::jsonb,
          metadata_json = $8::jsonb,
          updated_at = now(),
          completed_at = now()
      where id = $1 and status <> 'cancelled'`,
      [
        jobId,
        metadata.content_type_detected,
        metadata.audio_duration_seconds,
        metadata.detected_format,
        metadata.audio_codec,
        JSON.stringify(transcript),
        JSON.stringify(summary),
        JSON.stringify(metadata)
      ]
    );
    if (completed.rowCount === 0) {
      log("job.completion_skipped_cancelled", { job_id: jobId });
      return;
    }
    log("job.completed", { job_id: jobId, duration_seconds: metadata.audio_duration_seconds });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message === "JOB_CANCELLED") {
      log("job.stopped_cancelled", { job_id: jobId });
      return;
    }
    if (REJECTION_ERRORS.has(message)) {
      await markRejected(jobId, message);
    } else {
      await markFailed(jobId, message);
    }
  }
}

async function main(): Promise<void> {
  await ensureSchema();
  const redis = createClient({ url: redisUrl });
  await redis.connect();
  log("worker.ready", { queue: queueName });
  for (;;) {
    const item = await redis.brPop(queueName, 5);
    if (!item) continue;
    log("queue.received", { job_id: item.element, queue: queueName });
    await handleJob(item.element);
  }
}

await main();
