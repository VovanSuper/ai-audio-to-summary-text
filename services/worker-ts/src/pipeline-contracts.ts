export type Word = { start: number; end: number; word: string; speaker: string };
export type TranscriptSegment = { speaker: string; start_seconds: number; end_seconds: number; text: string };
export type PipelineStage = "validating" | "normalizing" | "transcribing" | "diarizing" | "aligning" | "summarizing";
export type StageReporter = (stage: PipelineStage, message: string, progressPercent?: number) => void | Promise<void>;
export type MediaReporter = (metadata: Record<string, unknown>) => void | Promise<void>;

export interface ProcessedResult {
  metadata: {
    runtime: string;
    content_type_detected: string;
    detected_format: string;
    audio_codec: string;
    audio_duration_seconds: number;
    normalized_storage_key?: string;
    asr_provider: string;
    diarization_provider: string;
    summary_provider: string;
  };
  transcript: TranscriptSegment[];
  summary: Record<string, unknown>;
}
