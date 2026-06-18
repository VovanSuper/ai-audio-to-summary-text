import { describe, expect, test } from "vitest";

import { audioStreamNames, createStreamEnvelope, type ModelResultMessage } from "@audioscratch/shared/src/contracts.js";
import { WorkerOrchestrator, type OrchestratorDb, type OrchestratorPublisher } from "../src/orchestrator.js";

class FakePublisher implements OrchestratorPublisher {
  published: Array<{ stream: string; message: any }> = [];

  async publish(stream: string, message: any) {
    this.published.push({ stream, message });
  }
}

class FakeDb implements OrchestratorDb {
  jobs = new Map<string, any>([
    ["job-1", { id: "job-1", status: "queued", storage_key: "uploads/job-1.bin", attempt_count: 0, metadata_json: {}, processed_keys: [] }]
  ]);
  updates: Array<{ jobId: string; patch: Record<string, unknown>; idempotencyKey?: string }> = [];

  async getJob(jobId: string) {
    return this.jobs.get(jobId) ?? null;
  }

  async applyJobPatch(jobId: string, patch: Record<string, unknown>, idempotencyKey?: string) {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error("JOB_NOT_FOUND");
    if (idempotencyKey && job.processed_keys.includes(idempotencyKey)) return false;
    if (idempotencyKey) job.processed_keys.push(idempotencyKey);
    Object.assign(job, patch);
    this.updates.push({ jobId, patch, idempotencyKey });
    return true;
  }
}

describe("WorkerOrchestrator", () => {
  test("dispatches queued jobs to the media task stream", async () => {
    const publisher = new FakePublisher();
    const orchestrator = new WorkerOrchestrator(new FakeDb(), publisher);

    await orchestrator.handleJobAccepted(createStreamEnvelope({
      job_id: "job-1",
      stage: "queued",
      attempt: 1,
      idempotency_key: "job-1:queued:1",
      payload: { type: "job.accepted" }
    }));

    expect(publisher.published[0].stream).toBe(audioStreamNames.mediaTasks);
    expect(publisher.published[0].message.payload).toEqual(expect.objectContaining({
      type: "media.extract_wav",
      input_storage_key: "uploads/job-1.bin"
    }));
  });

  test("persists media result and dispatches model task", async () => {
    const db = new FakeDb();
    const publisher = new FakePublisher();
    const orchestrator = new WorkerOrchestrator(db, publisher);

    await orchestrator.handleMediaResult(createStreamEnvelope({
      job_id: "job-1",
      stage: "validating",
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
      }
    }));

    expect(db.jobs.get("job-1")).toEqual(expect.objectContaining({
      status: "transcribing",
      normalized_storage_key: "normalized/job-1.wav",
      duration_seconds: 60
    }));
    expect(publisher.published[0].stream).toBe(audioStreamNames.modelTasks);
  });

  test("persists model result, completes job, and ignores duplicate result keys", async () => {
    const db = new FakeDb();
    db.jobs.get("job-1").normalized_storage_key = "normalized/job-1.wav";
    const publisher = new FakePublisher();
    const orchestrator = new WorkerOrchestrator(db, publisher);
    const result = createStreamEnvelope({
      job_id: "job-1",
      stage: "diarizing",
      attempt: 1,
      idempotency_key: "job-1:model-result:1",
      payload: {
        type: "model.result",
        status: "ok",
        asr_json: { words: [{ speaker: "Speaker 1", text: "hello", start: 0, end: 1 }] },
        diarization_json: { turns: [] },
        warnings: []
      } satisfies ModelResultMessage
    });

    await orchestrator.handleModelResult(result);
    await orchestrator.handleModelResult(result);

    expect(db.jobs.get("job-1")).toEqual(expect.objectContaining({
      status: "completed",
      asr_json: { words: [{ speaker: "Speaker 1", text: "hello", start: 0, end: 1 }] },
      diarization_json: { turns: [] }
    }));
    expect(db.updates.filter((update) => update.idempotencyKey === "job-1:model-result:1")).toHaveLength(1);
  });

  test("parks retryable model errors as failed_resumable after the attempt cap", async () => {
    const db = new FakeDb();
    db.jobs.get("job-1").attempt_count = 3;
    const orchestrator = new WorkerOrchestrator(db, new FakePublisher(), { maxAttempts: 3 });

    await orchestrator.handleModelResult(createStreamEnvelope({
      job_id: "job-1",
      stage: "diarizing",
      attempt: 3,
      idempotency_key: "job-1:model-error:3",
      payload: {
        type: "model.result",
        status: "retryable_error",
        error: { code: "MODEL_OOM", message: "out of memory", transient: true, resume_stage: "diarizing" },
        warnings: []
      }
    }));

    expect(db.jobs.get("job-1")).toEqual(expect.objectContaining({
      status: "failed_resumable",
      error_code: "MODEL_OOM",
      error_transient: true,
      resume_stage: "diarizing"
    }));
  });
});
