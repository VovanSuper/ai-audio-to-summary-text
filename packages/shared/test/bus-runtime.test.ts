import { describe, expect, test } from "vitest";

import { audioStreamNames, streamConsumerGroups } from "../src/contracts.js";
import {
  bootstrapConsumerGroups,
  defaultConsumerGroupSpecs,
  ensureConsumerGroup,
  isBusyGroupError,
  type ConsumerGroupRedis
} from "../src/bus-runtime.js";

class FakeGroupRedis implements ConsumerGroupRedis {
  calls: Array<{ key: string; group: string; id: string; mkstream: boolean }> = [];
  existing = new Set<string>();
  failWith?: Error;

  async xGroupCreate(key: string, group: string, id: string, options?: { MKSTREAM?: boolean }) {
    this.calls.push({ key, group, id, mkstream: Boolean(options?.MKSTREAM) });
    if (this.failWith) throw this.failWith;
    const token = `${key}/${group}`;
    if (this.existing.has(token)) {
      throw new Error("BUSYGROUP Consumer Group name already exists");
    }
    this.existing.add(token);
    return "OK";
  }
}

describe("ensureConsumerGroup", () => {
  test("creates a group with MKSTREAM and the default $ start id", async () => {
    const redis = new FakeGroupRedis();
    const created = await ensureConsumerGroup(redis, "audio.jobs", "audio-workers");
    expect(created).toBe(true);
    expect(redis.calls[0]).toEqual({ key: "audio.jobs", group: "audio-workers", id: "$", mkstream: true });
  });

  test("honors an explicit start id", async () => {
    const redis = new FakeGroupRedis();
    await ensureConsumerGroup(redis, "audio.jobs", "audio-workers", { startId: "0" });
    expect(redis.calls[0].id).toBe("0");
  });

  test("returns false (not an error) when the group already exists", async () => {
    const redis = new FakeGroupRedis();
    await ensureConsumerGroup(redis, "audio.jobs", "audio-workers");
    const second = await ensureConsumerGroup(redis, "audio.jobs", "audio-workers");
    expect(second).toBe(false);
  });

  test("re-throws non-BUSYGROUP errors", async () => {
    const redis = new FakeGroupRedis();
    redis.failWith = new Error("NOAUTH Authentication required");
    await expect(ensureConsumerGroup(redis, "audio.jobs", "audio-workers")).rejects.toThrow(/NOAUTH/);
  });
});

describe("isBusyGroupError", () => {
  test("matches BUSYGROUP message regardless of wrapper", () => {
    expect(isBusyGroupError(new Error("BUSYGROUP already exists"))).toBe(true);
    expect(isBusyGroupError("BUSYGROUP already exists")).toBe(true);
    expect(isBusyGroupError(new Error("WRONGTYPE"))).toBe(false);
  });
});

describe("bootstrapConsumerGroups", () => {
  test("creates all canonical groups once and is idempotent on re-run", async () => {
    const redis = new FakeGroupRedis();

    const first = await bootstrapConsumerGroups(redis, defaultConsumerGroupSpecs);
    expect(first.created).toHaveLength(defaultConsumerGroupSpecs.length);
    expect(first.existing).toHaveLength(0);

    const second = await bootstrapConsumerGroups(redis, defaultConsumerGroupSpecs);
    expect(second.created).toHaveLength(0);
    expect(second.existing).toHaveLength(defaultConsumerGroupSpecs.length);
  });

  test("default specs cover every pipeline stream with its canonical group", () => {
    const byStream = Object.fromEntries(defaultConsumerGroupSpecs.map((spec) => [spec.stream, spec.group]));
    expect(byStream[audioStreamNames.jobs]).toBe(streamConsumerGroups.jobs);
    expect(byStream[audioStreamNames.mediaTasks]).toBe(streamConsumerGroups.mediaTasks);
    expect(byStream[audioStreamNames.modelTasks]).toBe(streamConsumerGroups.modelTasks);
    expect(byStream[audioStreamNames.mediaResults]).toBe(streamConsumerGroups.mediaResults);
    expect(byStream[audioStreamNames.modelResults]).toBe(streamConsumerGroups.modelResults);
    expect(byStream[audioStreamNames.events]).toBe(streamConsumerGroups.events);
  });
});
