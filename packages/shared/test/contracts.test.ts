import { describe, expect, test } from "vitest";

import {
  defaultMediaPolicy,
  deadLetterStreamNames,
  jobEventSeverities,
  audioStreamNames,
  createStreamEnvelope,
  mediaPolicyFromEnv,
  streamConsumerGroups,
  jobStatuses,
  terminalJobStatuses,
  type AudioJobListItem,
  type JobOwner,
  type JobEventPayload,
  type MediaTaskMessage,
  type ModelTaskMessage,
  type StreamEnvelope
} from "../src/contracts";

describe("shared production contracts", () => {
  test("defines canonical Redis Stream names for the vertical slice", () => {
    expect(audioStreamNames).toEqual({
      jobs: "audio.jobs",
      mediaTasks: "audio.media.tasks",
      mediaResults: "audio.media.results",
      modelTasks: "audio.model.tasks",
      modelResults: "audio.model.results",
      events: "audio.events",
      eventNotify: "audio.events.notify"
    });
  });

  test("includes resumable production job states", () => {
    expect(jobStatuses).toContain("retrying");
    expect(jobStatuses).toContain("failed_resumable");
    expect(terminalJobStatuses).toEqual(["completed", "rejected", "failed", "failed_resumable", "cancelled"]);
  });

  test("defines canonical consumer groups and dead-letter streams", () => {
    expect(streamConsumerGroups).toEqual({
      jobs: "audio-workers",
      mediaTasks: "media-workers",
      mediaResults: "orchestrator-media-results",
      modelTasks: "model-workers",
      modelResults: "orchestrator-model-results",
      events: "event-consumers"
    });
    expect(deadLetterStreamNames).toEqual({
      jobs: "audio.jobs.dlq",
      mediaTasks: "audio.media.tasks.dlq",
      mediaResults: "audio.media.results.dlq",
      modelTasks: "audio.model.tasks.dlq",
      modelResults: "audio.model.results.dlq",
      events: "audio.events.dlq"
    });
  });

  test("exports the default MVP media policy", () => {
    expect(defaultMediaPolicy).toEqual({
      allowed_kinds: ["audio"],
      max_size_bytes: 50 * 1024 * 1024,
      max_duration_seconds: 7200,
      target_audio: { container: "wav", sample_rate_hz: 16000, channels: 1 }
    });
  });

  test("builds media policy from environment-compatible values", () => {
    expect(mediaPolicyFromEnv({
      MEDIA_ALLOWED_KINDS: "audio, video,document",
      MEDIA_MAX_SIZE_BYTES: "123456",
      MEDIA_MAX_DURATION_SECONDS: "90",
      MEDIA_TARGET_SAMPLE_RATE_HZ: "8000",
      MEDIA_TARGET_CHANNELS: "2"
    })).toEqual({
      allowed_kinds: ["audio", "video"],
      max_size_bytes: 123456,
      max_duration_seconds: 90,
      target_audio: { container: "wav", sample_rate_hz: 8000, channels: 2 }
    });
  });

  test("falls back to legacy upload and duration environment names", () => {
    expect(mediaPolicyFromEnv({
      MEDIA_ALLOWED_KINDS: "document",
      MEDIA_MAX_SIZE_BYTES: "bad",
      MAX_UPLOAD_BYTES: "654321",
      MEDIA_MAX_DURATION_SECONDS: "bad",
      MAX_AUDIO_SECONDS: "120",
      MEDIA_TARGET_SAMPLE_RATE_HZ: "0",
      MEDIA_TARGET_CHANNELS: "-1"
    })).toEqual({
      allowed_kinds: ["audio"],
      max_size_bytes: 654321,
      max_duration_seconds: 120,
      target_audio: { container: "wav", sample_rate_hz: 16000, channels: 1 }
    });
  });

  test("locks owner, list item, and event payload shapes", () => {
    expect(jobEventSeverities).toEqual(["info", "warning", "error"]);

    const owner: JobOwner = {
      subject: "user-1",
      issuer: "https://auth.corp.site/realms/audio",
      username: "ivan",
      email: "ivan@example.com",
      display_name: "Ivan Petrov"
    };
    const event: JobEventPayload = {
      severity: "warning",
      code: "MODEL_RETRY",
      message: "Retrying model sidecar",
      data: { attempt: 2 }
    };
    const listItem: AudioJobListItem = {
      job_id: "job-1",
      status: "retrying",
      progress: { stage: "retrying", percent: 5, message: "Waiting for retry" },
      file: {
        original_filename: "meeting.mp3",
        size_bytes: 1024,
        duration_seconds: null,
        detected_format: null,
        audio_codec: null
      },
      owner,
      created_at: "2026-06-22T09:00:00.000Z",
      updated_at: "2026-06-22T09:05:00.000Z",
      completed_at: null,
      error: { code: "MODEL_RETRY", message: "retrying", transient: true },
      warnings: [event]
    };

    expect(listItem.owner?.subject).toBe("user-1");
    expect(listItem.warnings[0].severity).toBe("warning");
  });

  test("creates stream envelopes with the required idempotency fields", () => {
    const envelope = createStreamEnvelope({
      job_id: "11111111-1111-1111-1111-111111111111",
      stage: "validating",
      attempt: 2,
      payload: { type: "media.extract_wav" },
      idempotency_key: "11111111-1111-1111-1111-111111111111:validating:2"
    });

    expect(envelope).toEqual(expect.objectContaining({
      schema_version: 1,
      job_id: "11111111-1111-1111-1111-111111111111",
      stage: "validating",
      attempt: 2,
      idempotency_key: "11111111-1111-1111-1111-111111111111:validating:2",
      payload: { type: "media.extract_wav" }
    }));
    expect(envelope.message_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(envelope.correlation_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Date.parse(envelope.created_at)).not.toBeNaN();
  });

  test("creates deterministic stream envelopes when IDs and timestamps are supplied", () => {
    const envelope = createStreamEnvelope({
      job_id: "job-1",
      stage: "queued",
      attempt: 1,
      payload: { type: "job.accepted" },
      idempotency_key: "job-1:queued:1",
      message_id: "message-1",
      correlation_id: "correlation-1",
      created_at: "2026-06-22T09:00:00.000Z"
    });

    expect(envelope).toEqual({
      schema_version: 1,
      message_id: "message-1",
      correlation_id: "correlation-1",
      job_id: "job-1",
      stage: "queued",
      attempt: 1,
      created_at: "2026-06-22T09:00:00.000Z",
      idempotency_key: "job-1:queued:1",
      payload: { type: "job.accepted" }
    });
  });

  test("media and model task contracts carry policy and normalized input keys", () => {
    const mediaTask: StreamEnvelope<MediaTaskMessage> = createStreamEnvelope({
      job_id: "job-1",
      stage: "validating",
      attempt: 1,
      idempotency_key: "job-1:media:1",
      payload: {
        type: "media.extract_wav",
        input_storage_key: "uploads/job-1.bin",
        policy: {
          allowed_kinds: ["audio"],
          max_size_bytes: 50 * 1024 * 1024,
          max_duration_seconds: 7200,
          target_audio: { container: "wav", sample_rate_hz: 16000, channels: 1 }
        }
      }
    });

    const modelTask: StreamEnvelope<ModelTaskMessage> = createStreamEnvelope({
      job_id: "job-1",
      stage: "transcribing",
      attempt: 1,
      idempotency_key: "job-1:model:1",
      payload: {
        type: "model.asr_diarize",
        normalized_storage_key: "normalized/job-1.wav",
        asr_model: "mock-asr",
        diarization_model: "mock-diarization"
      }
    });

    expect(mediaTask.payload.policy.target_audio.sample_rate_hz).toBe(16000);
    expect(modelTask.payload.normalized_storage_key).toBe("normalized/job-1.wav");
  });
});
