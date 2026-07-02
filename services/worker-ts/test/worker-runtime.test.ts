import { describe, expect, test } from "vitest";

import {
  audioStreamNames,
  createStreamEnvelope,
  defaultMediaPolicy,
  streamConsumerGroups,
  type MediaResultMessage,
  type ModelResultMessage
} from "@audioscratch/shared/src/contracts";
import { PostgresOrchestratorDb, readAndHandleWorkerMessage, type WorkerRuntimeRedis } from "../src/worker-runtime";
import { WorkerOrchestrator } from "../src/orchestrator";

class FakePool {
  calls: Array<{ sql: string; values: unknown[] }> = [];
  results: Array<{ rows: any[]; rowCount?: number }> = [];

  async query(sql: string, values: unknown[] = []) {
    this.calls.push({ sql, values });
    return this.results.shift() ?? { rows: [], rowCount: 0 };
  }
}

class FakeRedis implements WorkerRuntimeRedis {
  reads: unknown[] = [];
  readCalls: Array<{ group: string; consumer: string; streams: Array<{ key: string; id: string }>; options?: { COUNT?: number; BLOCK?: number } }> = [];
  added: Array<{ stream: string; fields: Record<string, string> }> = [];
  acked: Array<{ stream: string; group: string; id: string }> = [];

  async xReadGroup(group: string, consumer: string, streams: Array<{ key: string; id: string }>, options?: { COUNT?: number; BLOCK?: number }) {
    this.readCalls.push({ group, consumer, streams, options });
    const next = this.reads[0];
    const streamName = Array.isArray(next) && next[0] && typeof next[0] === "object"
      ? String((next[0] as { name?: unknown; key?: unknown }).name ?? (next[0] as { key?: unknown }).key ?? "")
      : "";
    if (!streamName || streams.some((stream) => stream.key === streamName)) {
      return this.reads.shift() ?? null;
    }
    return null;
  }

  async xAdd(stream: string, _id: "*", fields: Record<string, string>) {
    this.added.push({ stream, fields });
    return `${this.added.length}-0`;
  }

  async xAck(stream: string, group: string, id: string) {
    this.acked.push({ stream, group, id });
    return 1;
  }
}

function streamRead(stream: string, id: string, envelope: unknown) {
  return [{
    name: stream,
    messages: [{ id, message: { payload: JSON.stringify(envelope) } }]
  }];
}

describe("PostgresOrchestratorDb", () => {
  test("loads jobs by id", async () => {
    const pool = new FakePool();
    pool.results.push({ rows: [{ id: "job-1", status: "queued" }] });
    const db = new PostgresOrchestratorDb(pool);

    await expect(db.getJob("job-1")).resolves.toEqual({ id: "job-1", status: "queued" });

    expect(pool.calls[0].sql).toContain("select * from jobs where id = $1");
    expect(pool.calls[0].values).toEqual(["job-1"]);
  });

  test("patches only when the idempotency key has not been processed", async () => {
    const pool = new FakePool();
    pool.results.push({ rows: [{ id: "job-1" }], rowCount: 1 });
    const db = new PostgresOrchestratorDb(pool);

    await expect(db.applyJobPatch("job-1", {
      status: "transcribing",
      progress_percent: 45,
      asr_json: { words: [] },
      completed_at: "2026-06-19T00:00:00.000Z"
    }, "job-1:model-result:1")).resolves.toBe(true);

    expect(pool.calls[0].sql).toContain("not ($2 = any(processed_idempotency_keys))");
    expect(pool.calls[0].sql).toContain("processed_idempotency_keys = array_append(processed_idempotency_keys, $2)");
    expect(pool.calls[0].sql).toContain("asr_json = $");
    expect(pool.calls[0].values[0]).toBe("job-1");
    expect(pool.calls[0].values[1]).toBe("job-1:model-result:1");
    expect(pool.calls[0].values).toContain(JSON.stringify({ words: [] }));
  });

  test("returns false when an idempotency key was already applied", async () => {
    const pool = new FakePool();
    pool.results.push({ rows: [], rowCount: 0 });
    const db = new PostgresOrchestratorDb(pool);

    await expect(db.applyJobPatch("job-1", { status: "completed" }, "job-1:model-result:1")).resolves.toBe(false);
  });
});

describe("readAndHandleWorkerMessage", () => {
  test("reads each orchestrator stream with its configured consumer group", async () => {
    const redis = new FakeRedis();
    const orchestrator = new WorkerOrchestrator(new PostgresOrchestratorDb(new FakePool()), { publish: async () => {} });

    await expect(readAndHandleWorkerMessage(redis, { consumer: "worker-1", orchestrator, blockMs: 9 })).resolves.toBe(false);

    expect(redis.readCalls).toEqual([
      {
        group: streamConsumerGroups.jobs,
        consumer: "worker-1",
        streams: [{ key: audioStreamNames.jobs, id: ">" }],
        options: { COUNT: 1, BLOCK: 3 }
      },
      {
        group: streamConsumerGroups.mediaResults,
        consumer: "worker-1",
        streams: [{ key: audioStreamNames.mediaResults, id: ">" }],
        options: { COUNT: 1, BLOCK: 3 }
      },
      {
        group: streamConsumerGroups.modelResults,
        consumer: "worker-1",
        streams: [{ key: audioStreamNames.modelResults, id: ">" }],
        options: { COUNT: 1, BLOCK: 3 }
      }
    ]);
  });

  test("routes accepted jobs to media dispatch and acks the jobs stream", async () => {
    const redis = new FakeRedis();
    const pool = new FakePool();
    pool.results.push(
      { rows: [{ id: "job-1", status: "queued", storage_key: "uploads/job-1.bin", attempt_count: 0 }] },
      { rows: [{ id: "job-1" }], rowCount: 1 }
    );
    redis.reads.push(streamRead(audioStreamNames.jobs, "1-0", createStreamEnvelope({
      job_id: "job-1",
      stage: "queued",
      attempt: 1,
      idempotency_key: "job-1:queued:1",
      payload: { type: "job.accepted" }
    })));
    const orchestrator = new WorkerOrchestrator(new PostgresOrchestratorDb(pool), { publish: async (stream, message) => {
      await redis.xAdd(stream, "*", {
        message_id: message.message_id,
        job_id: message.job_id,
        stage: message.stage,
        payload: JSON.stringify(message)
      });
    } });

    await expect(readAndHandleWorkerMessage(redis, { consumer: "worker-1", orchestrator })).resolves.toBe(true);

    expect(redis.added[0].stream).toBe(audioStreamNames.mediaTasks);
    expect(JSON.parse(redis.added[0].fields.payload).payload.policy).toEqual(defaultMediaPolicy);
    expect(redis.acked).toEqual([{ stream: audioStreamNames.jobs, group: streamConsumerGroups.jobs, id: "1-0" }]);
  });

  test("routes media results to model tasks and acks media results", async () => {
    const redis = new FakeRedis();
    const pool = new FakePool();
    pool.results.push(
      { rows: [{ id: "job-1", processed_idempotency_keys: [] }] },
      { rows: [{ id: "job-1" }], rowCount: 1 },
      { rows: [{ id: "job-1" }], rowCount: 1 }
    );
    redis.reads.push(streamRead(audioStreamNames.mediaResults, "2-0", createStreamEnvelope({
      job_id: "job-1",
      stage: "normalizing",
      attempt: 1,
      idempotency_key: "job-1:media-result:1",
      payload: {
        type: "media.result",
        status: "ok",
        media: {
          kind: "audio",
          detected_format: "mp3",
          audio_codec: "mp3",
          duration_seconds: 60,
          normalized_storage_key: "normalized/job-1.wav"
        },
        warnings: []
      } satisfies MediaResultMessage
    })));
    const orchestrator = new WorkerOrchestrator(new PostgresOrchestratorDb(pool), { publish: async (stream, message) => {
      await redis.xAdd(stream, "*", {
        message_id: message.message_id,
        job_id: message.job_id,
        stage: message.stage,
        payload: JSON.stringify(message)
      });
    } });

    await expect(readAndHandleWorkerMessage(redis, { consumer: "worker-1", orchestrator })).resolves.toBe(true);

    expect(redis.added[0].stream).toBe(audioStreamNames.modelTasks);
    expect(redis.acked).toEqual([{ stream: audioStreamNames.mediaResults, group: streamConsumerGroups.mediaResults, id: "2-0" }]);
  });

  test("routes model results to completion and acks model results", async () => {
    const redis = new FakeRedis();
    const pool = new FakePool();
    pool.results.push({ rows: [{ id: "job-1" }], rowCount: 1 });
    redis.reads.push(streamRead(audioStreamNames.modelResults, "3-0", createStreamEnvelope({
      job_id: "job-1",
      stage: "diarizing",
      attempt: 1,
      idempotency_key: "job-1:model-result:1",
      payload: {
        type: "model.result",
        status: "ok",
        asr_json: { words: [{ speaker: "A", text: "hi", start: 0, end: 1 }] },
        diarization_json: { turns: [] },
        warnings: []
      } satisfies ModelResultMessage
    })));
    const orchestrator = new WorkerOrchestrator(new PostgresOrchestratorDb(pool), { publish: async (stream, message) => {
      await redis.xAdd(stream, "*", {
        message_id: message.message_id,
        job_id: message.job_id,
        stage: message.stage,
        payload: JSON.stringify(message)
      });
    } });

    await expect(readAndHandleWorkerMessage(redis, { consumer: "worker-1", orchestrator })).resolves.toBe(true);

    expect(redis.added).toEqual([]);
    expect(pool.calls[0].sql).toContain("transcript_json");
    expect(redis.acked).toEqual([{ stream: audioStreamNames.modelResults, group: streamConsumerGroups.modelResults, id: "3-0" }]);
  });

  test("returns false when no stream messages are available", async () => {
    const redis = new FakeRedis();
    const orchestrator = new WorkerOrchestrator(new PostgresOrchestratorDb(new FakePool()), { publish: async () => {} });

    await expect(readAndHandleWorkerMessage(redis, { consumer: "worker-1", orchestrator })).resolves.toBe(false);
  });
});
