import { describe, expect, test } from "vitest";
import { claimQueuedJob, requeueStaleJobs } from "../src/job-repository.js";
import { RedisJobQueue } from "../src/queue.js";

class FakePool {
  calls: Array<{ sql: string; values: unknown[] }> = [];
  queryResults: Array<{ rows: unknown[]; rowCount?: number }> = [];

  async query(sql: string, values: unknown[] = []) {
    this.calls.push({ sql, values });
    return this.queryResults.shift() ?? { rows: [], rowCount: 0 };
  }
}

class FakeRedis {
  pushed: Array<[string, string]> = [];
  removed: Array<[string, number, string]> = [];
  items: string[] = [];

  async lPush(name: string, value: string) {
    this.pushed.push([name, value]);
  }

  async lRem(name: string, count: number, value: string) {
    this.removed.push([name, count, value]);
  }

  async brPop(name: string, _timeout: number) {
    const element = this.items.shift();
    return element ? { key: name, element } : null;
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

  test("requeueStaleJobs pushes stale returned jobs once", async () => {
    const pool = new FakePool();
    pool.queryResults.push({ rows: [{ id: "job-1" }] }, { rows: [] });
    const redis = new FakeRedis();
    const queue = new RedisJobQueue(redis, "audio-jobs");

    await expect(requeueStaleJobs(pool, queue, 300)).resolves.toEqual(["job-1"]);
    await expect(requeueStaleJobs(pool, queue, 300)).resolves.toEqual([]);

    expect(redis.pushed).toEqual([["audio-jobs", "job-1"]]);
    expect(pool.calls[0].sql).toContain("heartbeat_at < now() - ($1::text)::interval");
    expect(pool.calls[0].sql).toContain("last_requeued_at = now()");
    expect(pool.calls[0].values).toEqual(["300 seconds"]);
  });

  test("RedisJobQueue wraps Redis list operations", async () => {
    const redis = new FakeRedis();
    redis.items.push("job-1");
    const queue = new RedisJobQueue(redis, "audio-jobs");

    await queue.enqueue("job-2");
    await expect(queue.dequeue(5)).resolves.toBe("job-1");
    await queue.remove("job-3");

    expect(redis.pushed).toEqual([["audio-jobs", "job-2"]]);
    expect(redis.removed).toEqual([["audio-jobs", 0, "job-3"]]);
  });
});
