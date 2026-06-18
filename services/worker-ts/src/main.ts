import { createClient } from "redis";
import { bootstrapConsumerGroups, defaultConsumerGroupSpecs, type ConsumerGroupRedis } from "@audioscratch/shared/src/bus-runtime.js";
import { ensureSchema, pool } from "./db.js";
import {
  claimQueuedJob,
  internalErrorCode,
  log,
  markCompleted,
  markFailed,
  markRejected,
  rejectionErrors,
  reportMediaInfo,
  requeueStaleJobs,
  setStatus,
  stageToErrorCode
} from "./job-repository.js";
import { processAudio } from "./pipeline.js";
import { RedisJobQueue } from "./queue.js";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379/0";
const queueName = process.env.QUEUE_NAME ?? "audio.jobs";
const jobStaleAfterSeconds = Number(process.env.JOB_STALE_AFTER_SECONDS ?? "300");
const workerId = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

function assertMockOnlyAtStartup(): void {
  const asr = (process.env.ASR_PROVIDER ?? "mock").toLowerCase();
  const dia = (process.env.DIARIZATION_PROVIDER ?? "mock").toLowerCase();
  const sum = (process.env.SUMMARY_PROVIDER ?? "mock").toLowerCase();
  const realProvider = (provider: string, name: string) =>
    provider !== "mock" && provider !== "none" && provider !== "disabled"
      ? `${name}=${provider} is not supported by the legacy inline worker-ts pipeline; use model-py sidecar contracts for model inference.`
      : null;
  const errs = [realProvider(asr, "ASR_PROVIDER"), realProvider(dia, "DIARIZATION_PROVIDER"), realProvider(sum, "SUMMARY_PROVIDER")].filter(
    (e): e is string => Boolean(e)
  );
  if (errs.length > 0) {
    log("worker.inline_provider_violation", { errors: errs });
    throw new Error(errs.join(" "));
  }
}

async function handleJob(jobId: string): Promise<void> {
  const row = await claimQueuedJob(pool, jobId, workerId);
  if (!row) {
    log("job.skipped_unclaimed", { job_id: jobId });
    return;
  }
  const currentStage = { name: "validating" };
  try {
    log("job.started", { job_id: jobId, storage_key: row.storage_key });

    const stageReporter = async (stage: string, message: string, progressPercent?: number) => {
      currentStage.name = stage;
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
      const code = stageToErrorCode[currentStage.name] ?? internalErrorCode;
      await markFailed(pool, jobId, message, code);
    }
  }
}

async function main(): Promise<void> {
  assertMockOnlyAtStartup();
  await ensureSchema();
  const redis = createClient({ url: redisUrl });
  await redis.connect();
  const groups = await bootstrapConsumerGroups(redis as unknown as ConsumerGroupRedis, defaultConsumerGroupSpecs);
  log("worker.consumer_groups_ready", { created: groups.created, existing: groups.existing });
  const queue = new RedisJobQueue(redis, queueName, "workers", workerId);
  await requeueStaleJobs(pool, queue, jobStaleAfterSeconds);
  log("worker.ready", { queue: queueName });
  while (true) {
    let jobId: string | null;
    try {
      jobId = await queue.dequeue(5);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log("queue.dequeue_failed", { message });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      continue;
    }
    if (!jobId) continue;
    log("queue.received", { job_id: jobId, queue: queueName });
    await handleJob(jobId);
    await queue.remove(jobId);
  }
}

await main();
