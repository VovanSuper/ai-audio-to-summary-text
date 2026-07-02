import { createClient } from "redis";
import { bootstrapConsumerGroups, defaultConsumerGroupSpecs, type ConsumerGroupRedis } from "@audioscratch/shared/src/bus-runtime";
import { mediaPolicyFromEnv } from "@audioscratch/shared/src/contracts";
import { RedisStreamsBus } from "@audioscratch/shared/src/streams";
import { ensureSchema, pool } from "./db";
import { log, requeueStaleJobs } from "./job-repository";
import { RedisJobQueue } from "./queue";
import { WorkerOrchestrator } from "./orchestrator";
import { PostgresOrchestratorDb, readAndHandleWorkerMessage, type WorkerRuntimeRedis } from "./worker-runtime";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379/0";
const queueName = process.env.QUEUE_NAME ?? "audio.jobs";
const jobStaleAfterSeconds = Number(process.env.JOB_STALE_AFTER_SECONDS ?? "300");
const workerId = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

async function main(): Promise<void> {
  await ensureSchema();
  const redis = createClient({ url: redisUrl });
  await redis.connect();
  const groups = await bootstrapConsumerGroups(redis as unknown as ConsumerGroupRedis, defaultConsumerGroupSpecs);
  log("worker.consumer_groups_ready", { created: groups.created, existing: groups.existing });

  const queue = new RedisJobQueue(redis, queueName, undefined, workerId);
  await requeueStaleJobs(pool, queue, jobStaleAfterSeconds);

  const db = new PostgresOrchestratorDb(pool);
  const bus = new RedisStreamsBus(redis);
  const publisher = {
    publish: async (stream: string, message: Parameters<RedisStreamsBus["publish"]>[1]) => {
      await bus.publish(stream, message);
    }
  };
  const orchestrator = new WorkerOrchestrator(db, publisher, { mediaPolicy: mediaPolicyFromEnv() });
  log("worker.ready", { mode: "stream-orchestrator", queue: queueName, consumer: workerId });

  while (true) {
    try {
      await readAndHandleWorkerMessage(redis as unknown as WorkerRuntimeRedis, {
        consumer: workerId,
        orchestrator
      });
    } catch (err) {
      log("worker.stream_message_failed", { message: err instanceof Error ? err.message : String(err) });
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

await main();
