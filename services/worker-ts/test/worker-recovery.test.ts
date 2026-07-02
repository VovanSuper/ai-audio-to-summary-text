import { describe, expect, test } from "vitest";
import { streamConsumerGroups } from "@audioscratch/shared/src/contracts";
import { claimQueuedJob, requeueStaleJobs } from "../src/job-repository";
import { RedisJobQueue } from "../src/queue";

class FakePool {
  calls: Array<{ sql: string; values: unknown[] }> = [];
  queryResults: Array<{ rows: unknown[]; rowCount?: number }> = [];

  async query(sql: string, values: unknown[] = []) {
    this.calls.push({ sql, values });
    return this.queryResults.shift() ?? { rows: [], rowCount: 0 };
  }
}

class FakeRedis {
  added: Array<{ stream: string; fields: Record<string, string> }> = [];
  acked: Array<{ stream: string; group: string; id: string }> = [];
  items: Array<{ id: string; payload: string }> = [];

  async xAdd(stream: string, _id: "*", fields: Record<string, string>) {
    this.added.push({ stream, fields });
    return `${this.added.length}-0`;
  }

  async xAck(stream: string, group: string, id: string) {
    this.acked.push({ stream, group, id });
    return 1;
  }

  async xReadGroup(_group: string, _consumer: string, streams: Array<{ key: string; id: string }>) {
    const item = this.items.shift();
    if (!item) return null;
    return [{
      name: streams[0].key,
      messages: [{ id: item.id, message: { payload: item.payload } }]
    }];
  }
}

describe("worker recovery", () => {
  test("claimQueuedJob atomically claims only queued jobs", async () => {
    const pool = new FakePool();
    pool.queryResults.push({ rows: [{ id: "job-1", status: "validating" }] });

    const row = await claimQueuedJob(pool, "job-1", "worker-1");

    expect(row).toEqual({ id: "job-1", status: "validating" });
    expect(pool.calls[0].sql).toContain("where id = $1 and status = 'queued'");
    expect(pool.calls[0].sql).toContain("worker_id = $2");
    expect(pool.calls[0].sql).toContain("heartbeat_at = now()");
    expect(pool.calls[0].sql).toContain("attempt_count = attempt_count + 1");
    expect(pool.calls[0].values).toEqual(["job-1", "worker-1"]);
  });

  test("claimQueuedJob returns null when a job was cancelled or already claimed", async () => {
    const pool = new FakePool();
    pool.queryResults.push({ rows: [] });

    await expect(claimQueuedJob(pool, "job-1", "worker-1")).resolves.toBeNull();
  });

  test("requeueStaleJobs republishes stale returned jobs to audio.jobs stream once", async () => {
    const pool = new FakePool();
    pool.queryResults.push({ rows: [{ id: "job-1" }] }, { rows: [] });
    const redis = new FakeRedis();
    const queue = new RedisJobQueue(redis, "audio.jobs", streamConsumerGroups.jobs, "worker-1");

    await expect(requeueStaleJobs(pool, queue, 300)).resolves.toEqual(["job-1"]);
    await expect(requeueStaleJobs(pool, queue, 300)).resolves.toEqual([]);

    expect(redis.added[0].stream).toBe("audio.jobs");
    expect(JSON.parse(redis.added[0].fields.payload)).toEqual(expect.objectContaining({
      job_id: "job-1",
      stage: "queued",
      idempotency_key: "job-1:queued:1"
    }));
    expect(pool.calls[0].sql).toContain("heartbeat_at < now() - ($1::text)::interval");
    expect(pool.calls[0].sql).toContain("last_requeued_at = now()");
    expect(pool.calls[0].values).toEqual(["300 seconds"]);
  });

  test("RedisJobQueue consumes Redis Stream jobs and acks after removal", async () => {
    const redis = new FakeRedis();
    redis.items.push({
      id: "7-0",
      payload: JSON.stringify({
        schema_version: 1,
        message_id: "message-1",
        correlation_id: "correlation-1",
        job_id: "job-1",
        stage: "queued",
        attempt: 1,
        created_at: "2026-06-15T00:00:00.000Z",
        idempotency_key: "job-1:queued:1",
        payload: { type: "job.accepted" }
      })
    });
    const queue = new RedisJobQueue(redis, "audio.jobs", streamConsumerGroups.jobs, "worker-1");

    await queue.enqueue("job-2");
    await expect(queue.dequeue(5)).resolves.toBe("job-1");
    await queue.remove("job-1");

    expect(redis.added[0].stream).toBe("audio.jobs");
    expect(redis.acked).toEqual([{ stream: "audio.jobs", group: streamConsumerGroups.jobs, id: "7-0" }]);
  });
});
