import { describe, expect, test } from "vitest";
import { resolve } from "node:path";

import {
  audioStreamNames,
  createStreamEnvelope,
  defaultMediaPolicy,
  type MediaResultMessage,
  type MediaTaskMessage,
  type StreamEnvelope
} from "@audioscratch/shared/src/contracts";
import { mediaProbeFailure, type MediaProbe, type MediaValidationResult, type WavExtractor } from "../src/media";
import { handleMediaTask, type MediaResultPublisher } from "../src/media-worker";

const probe: MediaProbe = {
  kind: "audio",
  detected_format: "mp3",
  audio_codec: "mp3",
  duration_seconds: 60
};

class FakePublisher implements MediaResultPublisher {
  published: Array<{ stream: string; message: StreamEnvelope<MediaResultMessage> }> = [];

  async publish(stream: string, message: StreamEnvelope<MediaResultMessage>) {
    this.published.push({ stream, message });
  }
}

class FakeExtractor implements WavExtractor {
  calls: Array<{ inputStorageKey: string; jobId: string; probe: MediaProbe }> = [];

  async extractWav(inputStorageKey: string, jobId: string, mediaProbe: MediaProbe) {
    this.calls.push({ inputStorageKey, jobId, probe: mediaProbe });
    return `normalized/${jobId}.wav`;
  }
}

function mediaTask(policy = defaultMediaPolicy): StreamEnvelope<MediaTaskMessage> {
  return createStreamEnvelope({
    job_id: "job-1",
    stage: "validating",
    attempt: 2,
    idempotency_key: "job-1:media-task:2",
    payload: {
      type: "media.extract_wav",
      input_storage_key: "uploads/job-1.bin",
      policy
    }
  });
}

describe("handleMediaTask", () => {
  test("validates, normalizes, and publishes a media result envelope", async () => {
    const publisher = new FakePublisher();
    const extractor = new FakeExtractor();
    const validations: Array<{ path: string; policy: typeof defaultMediaPolicy }> = [];

    await handleMediaTask(mediaTask(), {
      storageRoot: "/data",
      publisher,
      extractor,
      validate: async (path, policy): Promise<MediaValidationResult> => {
        validations.push({ path, policy });
        return { ok: true, probe };
      }
    });

    expect(validations).toEqual([{ path: resolve("/data", "uploads/job-1.bin"), policy: defaultMediaPolicy }]);
    expect(extractor.calls[0]).toEqual({ inputStorageKey: "uploads/job-1.bin", jobId: "job-1", probe });
    expect(publisher.published[0].stream).toBe(audioStreamNames.mediaResults);
    expect(publisher.published[0].message).toEqual(expect.objectContaining({
      job_id: "job-1",
      stage: "normalizing",
      attempt: 2,
      idempotency_key: "job-1:media-result:2"
    }));
    expect(publisher.published[0].message.payload).toEqual({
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
    });
  });

  test("publishes rejected media results when validation fails", async () => {
    const publisher = new FakePublisher();
    const extractor = new FakeExtractor();

    await handleMediaTask(mediaTask(), {
      storageRoot: "/data",
      publisher,
      extractor,
      validate: async () => ({ ok: false, error: mediaProbeFailure("ffprobe unavailable") })
    });

    expect(extractor.calls).toEqual([]);
    expect(publisher.published[0].message.payload).toEqual({
      type: "media.result",
      status: "rejected",
      error: { code: "MEDIA_PROBE_FAILED", message: "ffprobe unavailable", transient: false, resume_stage: "validating" },
      warnings: []
    });
  });

  test("throws on unknown media task payloads", async () => {
    const publisher = new FakePublisher();
    const message = { ...mediaTask(), payload: { type: "unknown" } as any };

    await expect(handleMediaTask(message, {
      storageRoot: "/data",
      publisher,
      validate: async () => ({ ok: true, probe })
    })).rejects.toThrow("UNSUPPORTED_MEDIA_TASK");
    expect(publisher.published).toEqual([]);
  });
});
