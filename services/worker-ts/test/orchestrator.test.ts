import { describe, expect, test } from "vitest";

import { audioStreamNames, createStreamEnvelope, type MediaPolicy, type MediaResultMessage, type ModelResultMessage } from "@audioscratch/shared/src/contracts";
import { WorkerOrchestrator, type OrchestratorDb, type OrchestratorPublisher } from "../src/orchestrator";
import type { TranscriptSegment } from "../src/pipeline";

class FakePublisher implements OrchestratorPublisher {
  published: Array<{ stream: string; message: any }> = [];

  async publish(stream: string, message: any) {
    this.published.push({ stream, message });
  }
}

class FailingPublisher extends FakePublisher {
  async publish() {
    throw new Error("publish failed");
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

  test("dispatches media tasks with the configured media policy", async () => {
    const publisher = new FakePublisher();
    const policy: MediaPolicy = {
      allowed_kinds: ["audio", "video"],
      max_size_bytes: 123456,
      max_duration_seconds: 90,
      target_audio: { container: "wav", sample_rate_hz: 8000, channels: 2 }
    };
    const orchestrator = new WorkerOrchestrator(new FakeDb(), publisher, { mediaPolicy: policy });

    await orchestrator.handleJobAccepted(createStreamEnvelope({
      job_id: "job-1",
      stage: "queued",
      attempt: 1,
      idempotency_key: "job-1:queued:1",
      payload: { type: "job.accepted" }
    }));

    expect(publisher.published[0].message.payload.policy).toEqual(policy);
  });

  test("increments attempt count and ignores duplicate accepted job envelopes", async () => {
    const db = new FakeDb();
    const publisher = new FakePublisher();
    const orchestrator = new WorkerOrchestrator(db, publisher);
    const accepted = createStreamEnvelope({
      job_id: "job-1",
      stage: "queued",
      attempt: 1,
      idempotency_key: "job-1:queued:1",
      payload: { type: "job.accepted" }
    });

    await orchestrator.handleJobAccepted(accepted);
    await orchestrator.handleJobAccepted(accepted);

    expect(db.jobs.get("job-1").attempt_count).toBe(1);
    expect(publisher.published).toHaveLength(1);
    expect(publisher.published[0].message).toEqual(expect.objectContaining({
      attempt: 1,
      idempotency_key: "job-1:media-task:1"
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

  test("does not consume media result idempotency before publishing the model task", async () => {
    const db = new FakeDb();
    const orchestrator = new WorkerOrchestrator(db, new FailingPublisher());

    await expect(orchestrator.handleMediaResult(createStreamEnvelope({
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
    }))).rejects.toThrow("publish failed");

    expect(db.updates.some((update) => update.idempotencyKey === "job-1:media-result:1")).toBe(false);
  });

  test("skips duplicate media result dispatch after the result is fully handled", async () => {
    const db = new FakeDb();
    const publisher = new FakePublisher();
    const orchestrator = new WorkerOrchestrator(db, publisher);
    const result = createStreamEnvelope({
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
      } satisfies MediaResultMessage
    });

    await orchestrator.handleMediaResult(result);
    await orchestrator.handleMediaResult(result);

    expect(publisher.published).toHaveLength(1);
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

  test("uses configured summary provider when completing a model result", async () => {
    const db = new FakeDb();
    db.jobs.get("job-1").normalized_storage_key = "normalized/job-1.wav";
    const expectedSummary = {
      title: "Real Summary",
      short_summary: "Summarized from transcript",
      key_points: ["hello"],
      decisions: [],
      action_items: [],
      open_questions: [],
      speaker_notes: [],
      warnings: []
    };
    const seenTranscripts: TranscriptSegment[][] = [];
    const orchestrator = new WorkerOrchestrator(db, new FakePublisher(), {
      summaryProvider: async (transcript: TranscriptSegment[]) => {
        seenTranscripts.push(transcript);
        return expectedSummary;
      }
    } as any);

    await orchestrator.handleModelResult(createStreamEnvelope({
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
    }));

    expect(seenTranscripts).toEqual([[
      { speaker: "Speaker 1", start_seconds: 0, end_seconds: 1, text: "hello" }
    ]]);
    expect(db.jobs.get("job-1").summary_json).toEqual(expectedSummary);
  });

  test("re-dispatches retryable model errors below the attempt cap", async () => {
    const db = new FakeDb();
    db.jobs.get("job-1").attempt_count = 1;
    db.jobs.get("job-1").normalized_storage_key = "normalized/job-1.wav";
    const publisher = new FakePublisher();
    const orchestrator = new WorkerOrchestrator(db, publisher, { maxAttempts: 3 });

    await orchestrator.handleModelResult(createStreamEnvelope({
      job_id: "job-1",
      stage: "diarizing",
      attempt: 1,
      idempotency_key: "job-1:model-error:1",
      payload: {
        type: "model.result",
        status: "retryable_error",
        error: { code: "MODEL_BUSY", message: "try again", transient: true, resume_stage: "transcribing" },
        warnings: []
      }
    }));

    expect(db.jobs.get("job-1")).toEqual(expect.objectContaining({
      status: "retrying",
      attempt_count: 2,
      resume_stage: "transcribing"
    }));
    expect(publisher.published[0]).toEqual(expect.objectContaining({ stream: audioStreamNames.modelTasks }));
    expect(publisher.published[0].message).toEqual(expect.objectContaining({
      attempt: 2,
      idempotency_key: "job-1:model-task:2"
    }));
    expect(publisher.published[0].message.payload).toEqual(expect.objectContaining({
      type: "model.asr_diarize",
      normalized_storage_key: "normalized/job-1.wav"
    }));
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
