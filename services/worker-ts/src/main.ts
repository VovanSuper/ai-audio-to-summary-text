import { createClient } from "redis";
import { ensureSchema, pool } from "./db.js";
import {
  claimQueuedJob,
  log,
  markCompleted,
  markFailed,
  markRejected,
  rejectionErrors,
  reportMediaInfo,
  requeueStaleJobs,
  setStatus
} from "./job-repository.js";
import { processAudio } from "./pipeline.js";
import { RedisJobQueue } from "./queue.js";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379/0";
const queueName = process.env.QUEUE_NAME ?? "audio-jobs";
const jobStaleAfterSeconds = Number(process.env.JOB_STALE_AFTER_SECONDS ?? "300");
const workerId = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

async function handleJob(jobId: string): Promise<void> {
  const row = await claimQueuedJob(pool, jobId, workerId);
  if (!row) {
    log("job.skipped_unclaimed", { job_id: jobId });
    return;
  }
  try {
    log("job.started", { job_id: jobId, storage_key: row.storage_key });

    const stageReporter = async (stage: string, message: string, progressPercent?: number) => {
      await setStatus(pool, jobId, stage, message, progressPercent);
    };

    const mediaReporter = async (metadata: Record<string, unknown>) => {
      await reportMediaInfo(pool, jobId, metadata);
    };

    const { metadata, transcript, summary } = await processAudio(row.storage_key, stageReporter, mediaReporter);
    if (!(await markCompleted(pool, jobId, metadata, transcript, summary))) {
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
    if (rejectionErrors.has(message)) {
      await markRejected(pool, jobId, message);
    } else {
      await markFailed(pool, jobId, message);
    }
  }
}

async function main(): Promise<void> {
  await ensureSchema();
  const redis = createClient({ url: redisUrl });
  await redis.connect();
  const queue = new RedisJobQueue(redis, queueName);
  await requeueStaleJobs(pool, queue, jobStaleAfterSeconds);
  log("worker.ready", { queue: queueName });
  for (;;) {
    const jobId = await queue.dequeue(5);
    if (!jobId) continue;
    log("queue.received", { job_id: jobId, queue: queueName });
    await handleJob(jobId);
  }
}

await main();
