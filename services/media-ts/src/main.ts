import { createClient } from "redis";
import { audioStreamNames, streamConsumerGroups } from "@audioscratch/shared/src/contracts";
import { ensureConsumerGroup, type ConsumerGroupRedis } from "@audioscratch/shared/src/bus-runtime";
import { RedisStreamsBus } from "@audioscratch/shared/src/streams";
import { mediaPolicyFromEnv } from "./media";
import { readAndHandleMediaTask, type MediaWorkerRedis } from "./media-worker";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379/0";
const storageRoot = process.env.STORAGE_ROOT ?? "/data";
const mediaPolicy = mediaPolicyFromEnv();
const consumerId = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({
    ts: new Date().toISOString(),
    service: "media-ts",
    event,
    ...fields
  }));
}

async function main(): Promise<void> {
  const redis = createClient({ url: redisUrl });
  await redis.connect();
  const created = await ensureConsumerGroup(
    redis as unknown as ConsumerGroupRedis,
    audioStreamNames.mediaTasks,
    streamConsumerGroups.mediaTasks
  );
  const publisher = new RedisStreamsBus(redis);
  log("media.ready", {
    redis_url_configured: Boolean(redisUrl),
    consumer_group: streamConsumerGroups.mediaTasks,
    consumer: consumerId,
    group_created: created,
    policy: mediaPolicy
  });

  setInterval(() => {
    log("media.heartbeat");
  }, 60_000);

  while (true) {
    try {
      await readAndHandleMediaTask(redis as unknown as MediaWorkerRedis, {
        storageRoot,
        publisher,
        consumer: consumerId
      });
    } catch (err) {
      log("media.task_failed", { message: err instanceof Error ? err.message : String(err) });
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

await main();
