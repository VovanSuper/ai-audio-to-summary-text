// Redis Streams runtime bootstrap (Day 05 / T10).
//
// Stream *names* and *consumer-group* names are contract constants
// (`audioStreamNames`, `streamConsumerGroups`). What was missing is the
// idempotent creation of those consumer groups at service startup. A consumer
// group must exist before `XREADGROUP` can read from it, and `MKSTREAM` lets us
// create the group before any producer has written the first message.

import { audioStreamNames, streamConsumerGroups } from "./contracts.js";

export type ConsumerGroupRedis = {
  xGroupCreate(
    key: string,
    group: string,
    id: string,
    options?: { MKSTREAM?: boolean }
  ): Promise<unknown>;
};

export type ConsumerGroupSpec = {
  stream: string;
  group: string;
  /** Start id for a freshly created group. `$` = only new messages (default). */
  startId?: string;
};

export function isBusyGroupError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes("BUSYGROUP");
}

/**
 * Ensure a single consumer group exists. Returns `true` when it was created,
 * `false` when it already existed. Any non-BUSYGROUP error is re-thrown.
 */
export async function ensureConsumerGroup(
  redis: ConsumerGroupRedis,
  stream: string,
  group: string,
  options: { startId?: string } = {}
): Promise<boolean> {
  try {
    await redis.xGroupCreate(stream, group, options.startId ?? "$", { MKSTREAM: true });
    return true;
  } catch (err) {
    if (isBusyGroupError(err)) return false;
    throw err;
  }
}

/** Ensure every group in `specs` exists. Idempotent and safe to call on each boot. */
export async function bootstrapConsumerGroups(
  redis: ConsumerGroupRedis,
  specs: ConsumerGroupSpec[]
): Promise<{ created: string[]; existing: string[] }> {
  const created: string[] = [];
  const existing: string[] = [];
  for (const spec of specs) {
    const made = await ensureConsumerGroup(redis, spec.stream, spec.group, { startId: spec.startId });
    (made ? created : existing).push(`${spec.stream}/${spec.group}`);
  }
  return { created, existing };
}

/** Canonical consumer groups for the pipeline topology. */
export const defaultConsumerGroupSpecs: ConsumerGroupSpec[] = [
  { stream: audioStreamNames.jobs, group: streamConsumerGroups.jobs },
  { stream: audioStreamNames.mediaTasks, group: streamConsumerGroups.mediaTasks },
  { stream: audioStreamNames.mediaResults, group: streamConsumerGroups.mediaResults },
  { stream: audioStreamNames.modelTasks, group: streamConsumerGroups.modelTasks },
  { stream: audioStreamNames.modelResults, group: streamConsumerGroups.modelResults },
  { stream: audioStreamNames.events, group: streamConsumerGroups.events }
];
