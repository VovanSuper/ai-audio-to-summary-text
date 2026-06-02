export const jobStatuses = [
  "queued",
  "validating",
  "rejected",
  "normalizing",
  "transcribing",
  "diarizing",
  "aligning",
  "summarizing",
  "completed",
  "failed",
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

export const percentByStatus: Record<(typeof jobStatuses)[number], number> = {
  queued: 5,
  validating: 10,
  normalizing: 25,
  transcribing: 45,
  diarizing: 60,
  aligning: 70,
  summarizing: 85,
  completed: 100,
  rejected: 100,
  failed: 100,
  cancelled: 100
};

export type JobStatus = (typeof jobStatuses)[number];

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

export type AudioJobResult = {
  job_id: string;
  status: "completed";
  summary: Summary;
  transcript: TranscriptSegment[];
  metadata: Record<string, unknown>;
};
