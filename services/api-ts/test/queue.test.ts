import { describe, expect, test } from "vitest";
import { RedisJobQueue } from "../src/queue.js";

class FakeRedis {
  pushed: Array<[string, string]> = [];
  removed: Array<[string, number, string]> = [];

  async lPush(name: string, value: string) {
    this.pushed.push([name, value]);
  }

  async lRem(name: string, count: number, value: string) {
    this.removed.push([name, count, value]);
  }
}

describe("RedisJobQueue", () => {
  test("wraps API enqueue and remove operations", async () => {
    const redis = new FakeRedis();
    const queue = new RedisJobQueue(redis, "audio-jobs");

    await queue.enqueue("job-1");
    await queue.remove("job-2");

    expect(redis.pushed).toEqual([["audio-jobs", "job-1"]]);
    expect(redis.removed).toEqual([["audio-jobs", 0, "job-2"]]);
  });
});
