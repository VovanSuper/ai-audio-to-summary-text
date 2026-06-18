import { describe, expect, test } from "vitest";
import { RedisJobQueue } from "../src/queue.js";

class FakeRedis {
  added: Array<{ stream: string; id: string; fields: Record<string, string> }> = [];

  async xAdd(stream: string, id: "*", fields: Record<string, string>) {
    this.added.push({ stream, id, fields });
    return "1-0";
  }

  async xAck() {
    return 0;
  }
}

describe("RedisJobQueue", () => {
  test("publishes accepted jobs to the canonical audio.jobs stream", async () => {
    const redis = new FakeRedis();
    const queue = new RedisJobQueue(redis);

    await queue.enqueue("job-1");

    expect(redis.added).toHaveLength(1);
    expect(redis.added[0].stream).toBe("audio.jobs");
    expect(redis.added[0].fields.job_id).toBe("job-1");
    expect(JSON.parse(redis.added[0].fields.payload)).toEqual(expect.objectContaining({
      job_id: "job-1",
      stage: "queued",
      payload: { type: "job.accepted" }
    }));
  });
});
