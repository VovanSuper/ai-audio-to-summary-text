export const jobStatuses = [
  "queued",
  "validating",
  "rejected",
  "normalizing",
  "transcribing",
  "diarizing",
  "aligning",
  "summarizing",
  "retrying",
  "completed",
  "failed",
  "failed_resumable",
  "cancelled"
] as const;

export const activeJobStatuses = [
  "queued",
  "validating",
  "normalizing",
  "transcribing",
  "diarizing",
  "aligning",
  "summarizing"
] as const;

export const terminalJobStatuses = [
  "completed",
  "rejected",
  "failed",
  "failed_resumable",
  "cancelled"
] as const;

export const percentByStatus: Record<(typeof jobStatuses)[number], number> = {
  queued: 5,
  validating: 10,
  normalizing: 25,
  transcribing: 45,
  diarizing: 60,
  aligning: 70,
  summarizing: 85,
  retrying: 5,
  completed: 100,
  rejected: 100,
  failed: 100,
  failed_resumable: 100,
  cancelled: 100
};

export type JobStatus = (typeof jobStatuses)[number];

export const audioStreamNames = {
  jobs: "audio.jobs",
  mediaTasks: "audio.media.tasks",
  mediaResults: "audio.media.results",
  modelTasks: "audio.model.tasks",
  modelResults: "audio.model.results",
  events: "audio.events",
  eventNotify: "audio.events.notify"
} as const;

export const streamConsumerGroups = {
  jobs: "audio-workers",
  mediaTasks: "media-workers",
  mediaResults: "orchestrator-media-results",
  modelTasks: "model-workers",
  modelResults: "orchestrator-model-results",
  events: "event-consumers"
} as const;

export const deadLetterStreamNames = {
  jobs: "audio.jobs.dlq",
  mediaTasks: "audio.media.tasks.dlq",
  mediaResults: "audio.media.results.dlq",
  modelTasks: "audio.model.tasks.dlq",
  modelResults: "audio.model.results.dlq",
  events: "audio.events.dlq"
} as const;

export type PipelineStage = Extract<
  JobStatus,
  "queued" | "validating" | "normalizing" | "transcribing" | "diarizing" | "aligning" | "summarizing" | "retrying"
>;

export type StreamEnvelope<TPayload = unknown> = {
  schema_version: 1;
  message_id: string;
  correlation_id: string;
  job_id: string;
  stage: PipelineStage;
  attempt: number;
  created_at: string;
  idempotency_key: string;
  payload: TPayload;
};

export type MediaPolicy = {
  allowed_kinds: Array<"audio" | "video">;
  max_size_bytes: number;
  max_duration_seconds: number;
  target_audio: {
    container: "wav";
    sample_rate_hz: number;
    channels: number;
  };
};

export const defaultMediaPolicy: MediaPolicy = {
  allowed_kinds: ["audio"],
  max_size_bytes: 50 * 1024 * 1024,
  max_duration_seconds: 7200,
  target_audio: {
    container: "wav",
    sample_rate_hz: 16000,
    channels: 1
  }
};

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function allowedKindsFromEnv(value: string | undefined): Array<"audio" | "video"> {
  const kinds = (value ?? "")
    .split(",")
    .map((kind) => kind.trim())
    .filter((kind): kind is "audio" | "video" => kind === "audio" || kind === "video");
  return kinds.length > 0 ? [...new Set(kinds)] : [...defaultMediaPolicy.allowed_kinds];
}

export function mediaPolicyFromEnv(env: Record<string, string | undefined> = process.env): MediaPolicy {
  return {
    allowed_kinds: allowedKindsFromEnv(env.MEDIA_ALLOWED_KINDS),
    max_size_bytes: positiveInt(env.MEDIA_MAX_SIZE_BYTES, positiveInt(env.MAX_UPLOAD_BYTES, defaultMediaPolicy.max_size_bytes)),
    max_duration_seconds: positiveInt(env.MEDIA_MAX_DURATION_SECONDS, positiveInt(env.MAX_AUDIO_SECONDS, defaultMediaPolicy.max_duration_seconds)),
    target_audio: {
      container: "wav",
      sample_rate_hz: positiveInt(env.MEDIA_TARGET_SAMPLE_RATE_HZ, defaultMediaPolicy.target_audio.sample_rate_hz),
      channels: positiveInt(env.MEDIA_TARGET_CHANNELS, defaultMediaPolicy.target_audio.channels)
    }
  };
}

export type MediaTaskMessage = {
  type: "media.extract_wav";
  input_storage_key: string;
  policy: MediaPolicy;
};

export type MediaResultMessage = {
  type: "media.result";
  status: "ok" | "rejected" | "retryable_error";
  media?: {
    kind: "audio" | "video";
    detected_format: string;
    audio_codec: string;
    duration_seconds: number;
    normalized_storage_key: string;
  };
  error?: ResumableError;
  warnings: JobEventPayload[];
};

export type ModelTaskMessage = {
  type: "model.asr_diarize";
  normalized_storage_key: string;
  asr_model: string;
  diarization_model: string;
};

export type ModelResultMessage = {
  type: "model.result";
  status: "ok" | "retryable_error" | "failed";
  asr_json?: unknown;
  diarization_json?: unknown;
  error?: ResumableError;
  warnings: JobEventPayload[];
};

export type ResumableError = {
  code: string;
  message: string;
  transient: boolean;
  resume_stage?: PipelineStage;
  next_retry_at?: string;
};

export type JobEventPayload = {
  severity: JobEventSeverity;
  code: string;
  message: string;
  data?: Record<string, unknown>;
};

export const jobEventSeverities = ["info", "warning", "error"] as const;

export type JobEventSeverity = (typeof jobEventSeverities)[number];

export type CreateStreamEnvelopeInput<TPayload> = {
  job_id: string;
  stage: PipelineStage;
  attempt: number;
  payload: TPayload;
  idempotency_key: string;
  correlation_id?: string;
  message_id?: string;
  created_at?: string;
};

export function createStreamEnvelope<TPayload>(input: CreateStreamEnvelopeInput<TPayload>): StreamEnvelope<TPayload> {
  return {
    schema_version: 1,
    message_id: input.message_id ?? crypto.randomUUID(),
    correlation_id: input.correlation_id ?? crypto.randomUUID(),
    job_id: input.job_id,
    stage: input.stage,
    attempt: input.attempt,
    created_at: input.created_at ?? new Date().toISOString(),
    idempotency_key: input.idempotency_key,
    payload: input.payload
  };
}

export type ApiError = {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
};

export type AudioJobCreated = {
  job_id: string;
  status: JobStatus;
  created_at: string;
  links: {
    status: string;
    result: string;
  };
};

export type TranscriptSegment = {
  speaker: string;
  start_seconds: number;
  end_seconds: number;
  text: string;
};

export type Summary = {
  title: string;
  short_summary: string;
  key_points: string[];
  decisions: string[];
  action_items: Array<{
    owner: string | null;
    action: string;
    due_date: string | null;
  }>;
  open_questions: string[];
  speaker_notes: Array<{
    speaker: string;
    note: string;
  }>;
  warnings: string[];
};

export type AudioJobStatus = {
  job_id: string;
  status: JobStatus;
  progress: {
    stage: JobStatus;
    percent: number;
    message: string;
  };
  file: {
    original_filename: string;
    size_bytes: number;
    duration_seconds: number | null;
    detected_format: string | null;
    audio_codec: string | null;
  };
  created_at: string;
  updated_at: string;
  error: null | {
    code: string;
    message: string;
  };
};

export type JobOwner = {
  subject: string;
  issuer: string;
  username: string | null;
  email: string | null;
  display_name: string | null;
};

export type AudioJobListItem = AudioJobStatus & {
  owner?: JobOwner;
  completed_at: string | null;
  error: null | {
    code: string;
    message: string;
    transient?: boolean;
  };
  warnings: JobEventPayload[];
};

export type AudioJobResult = {
  job_id: string;
  status: "completed";
  summary: Summary;
  transcript: TranscriptSegment[];
  metadata: Record<string, unknown>;
};
