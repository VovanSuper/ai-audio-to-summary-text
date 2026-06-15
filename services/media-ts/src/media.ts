import type { MediaPolicy, MediaResultMessage } from "@audioscratch/shared/src/contracts.js";

export type MediaProbe = {
  kind: "audio" | "video";
  detected_format: string;
  audio_codec: string;
  duration_seconds: number;
};

export type WavExtractor = {
  extractWav(inputStorageKey: string, jobId: string, probe: MediaProbe): Promise<string>;
};

export const defaultMediaPolicy: MediaPolicy = {
  allowed_kinds: ["audio"],
  max_duration_seconds: 7200,
  target_audio: {
    container: "wav",
    sample_rate_hz: 16000,
    channels: 1
  }
};

export type CreateMediaResultInput = {
  jobId: string;
  inputStorageKey: string;
  probe: MediaProbe;
  policy: MediaPolicy;
  extractor: WavExtractor;
};

export async function createMediaResult(input: CreateMediaResultInput): Promise<MediaResultMessage> {
  if (!input.policy.allowed_kinds.includes(input.probe.kind)) {
    return rejected("UNSUPPORTED_MEDIA_TYPE", `${input.probe.kind} input is not allowed by MediaPolicy.`);
  }
  if (input.probe.duration_seconds > input.policy.max_duration_seconds) {
    return rejected("AUDIO_DURATION_TOO_LONG", `Media duration exceeds ${input.policy.max_duration_seconds} seconds.`);
  }

  const normalizedStorageKey = await input.extractor.extractWav(input.inputStorageKey, input.jobId, input.probe);
  return {
    type: "media.result",
    status: "ok",
    media: {
      kind: input.probe.kind,
      detected_format: input.probe.detected_format,
      audio_codec: input.probe.audio_codec,
      duration_seconds: input.probe.duration_seconds,
      normalized_storage_key: normalizedStorageKey
    },
    warnings: []
  };
}

function rejected(code: string, message: string): MediaResultMessage {
  return {
    type: "media.result",
    status: "rejected",
    error: { code, message, transient: false },
    warnings: []
  };
}
