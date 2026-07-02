import { describe, expect, test } from "vitest";

import { createMediaResult, defaultMediaPolicy, mediaPolicyFromEnv, type MediaProbe, type WavExtractor } from "../src/media";

const validAudioProbe: MediaProbe = {
  kind: "audio",
  detected_format: "mp3",
  audio_codec: "mp3",
  duration_seconds: 60
};

class FakeExtractor implements WavExtractor {
  async extractWav() {
    return "normalized/job-1.wav";
  }
}

describe("media-ts policy and extraction", () => {
  test("builds media policy from environment overrides", () => {
    expect(mediaPolicyFromEnv({
      MEDIA_ALLOWED_KINDS: "audio, video",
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

  test("uses defaults and fallback env names for invalid or missing media policy values", () => {
    expect(mediaPolicyFromEnv({
      MEDIA_ALLOWED_KINDS: "audio,document",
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

  test("rejects unsupported media kinds before extraction", async () => {
    const result = await createMediaResult({
      jobId: "job-1",
      inputStorageKey: "uploads/job-1.bin",
      probe: { ...validAudioProbe, kind: "video" },
      policy: defaultMediaPolicy,
      extractor: new FakeExtractor()
    });

    expect(result.status).toBe("rejected");
    expect(result.error?.code).toBe("UNSUPPORTED_MEDIA_TYPE");
  });

  test("rejects duration over policy limit", async () => {
    const result = await createMediaResult({
      jobId: "job-1",
      inputStorageKey: "uploads/job-1.bin",
      probe: { ...validAudioProbe, duration_seconds: 7201 },
      policy: defaultMediaPolicy,
      extractor: new FakeExtractor()
    });

    expect(result.status).toBe("rejected");
    expect(result.error?.code).toBe("AUDIO_DURATION_TOO_LONG");
  });

  test("returns normalized WAV metadata for valid audio", async () => {
    const result = await createMediaResult({
      jobId: "job-1",
      inputStorageKey: "uploads/job-1.bin",
      probe: validAudioProbe,
      policy: defaultMediaPolicy,
      extractor: new FakeExtractor()
    });

    expect(result).toEqual(expect.objectContaining({
      type: "media.result",
      status: "ok",
      warnings: []
    }));
    expect(result.media).toEqual({
      kind: "audio",
      detected_format: "mp3",
      audio_codec: "mp3",
      duration_seconds: 60,
      normalized_storage_key: "normalized/job-1.wav"
    });
  });

  test("is video-ready when policy allows video input", async () => {
    const result = await createMediaResult({
      jobId: "job-1",
      inputStorageKey: "uploads/job-1.mp4",
      probe: { ...validAudioProbe, kind: "video", detected_format: "mp4", audio_codec: "aac" },
      policy: { ...defaultMediaPolicy, allowed_kinds: ["audio", "video"] },
      extractor: new FakeExtractor()
    });

    expect(result.status).toBe("ok");
    expect(result.media?.kind).toBe("video");
  });
});
