import { mkdir, readFile } from "node:fs/promises";
import { join, parse } from "node:path";

import { groupWordsBySpeaker } from "./pipeline-alignment.js";
export { groupWordsBySpeaker } from "./pipeline-alignment.js";
export type { MediaReporter, PipelineStage, ProcessedResult, StageReporter, TranscriptSegment, Word } from "./pipeline-contracts.js";
import type { MediaReporter, ProcessedResult, StageReporter } from "./pipeline-contracts.js";
import { detectAudioSignature, ffprobe, normalizeAudio, validateProbe } from "./pipeline-media.js";
export { detectAudioSignature } from "./pipeline-media.js";
import { formatAsrProgress, orderedPipelineStages, report } from "./pipeline-progress.js";
export { formatAsrProgress, orderedPipelineStages } from "./pipeline-progress.js";
import { mockSummary, normalizeSummary, ollamaSummary, openAICompatibleSummary, parseJsonObject } from "./pipeline-summary.js";
export { mockSummary, normalizeSummary, openAICompatibleSummary, parseJsonObject } from "./pipeline-summary.js";
import { mockTranscribe } from "./pipeline-transcription.js";

const storageRoot = process.env.STORAGE_ROOT ?? "/data";

function assertMockOnly(): void {
  const asrProvider = (process.env.ASR_PROVIDER ?? "mock").toLowerCase();
  const diarizationProvider = (process.env.DIARIZATION_PROVIDER ?? "mock").toLowerCase();
  const summaryProvider = (process.env.SUMMARY_PROVIDER ?? "mock").toLowerCase();
  if (asrProvider !== "mock") {
    throw new Error(
      `worker-ts is a mock orchestration path. ASR_PROVIDER=${asrProvider} is not supported; use worker-py (compose profile typescript-prod) for real ASR.`
    );
  }
  if (diarizationProvider !== "mock" && diarizationProvider !== "none" && diarizationProvider !== "disabled") {
    throw new Error(
      `worker-ts is a mock orchestration path. DIARIZATION_PROVIDER=${diarizationProvider} is not supported; use worker-py for real diarization.`
    );
  }
  if (summaryProvider !== "mock") {
    throw new Error(
      `worker-ts is a mock orchestration path. SUMMARY_PROVIDER=${summaryProvider} is not supported; use worker-py for real summarization.`
    );
  }
}

export async function processAudio(
  storageKey: string,
  stageReporter?: StageReporter,
  mediaReporter?: MediaReporter
): Promise<ProcessedResult> {
  assertMockOnly();
  const inputPath = join(storageRoot, storageKey);
  await report(stageReporter, "validating", "Inspecting uploaded media", 10);
  const header = await readFile(inputPath).then((file) => file.subarray(0, 64));
  const signature = detectAudioSignature(header);
  if (!signature) throw new Error("UNSUPPORTED_MEDIA_TYPE");

  const probe = await ffprobe(inputPath);
  const { duration, detectedFormat, codec } = validateProbe(probe);

  const metadata: Record<string, unknown> = {
    runtime: "typescript",
    content_type_detected: signature,
    detected_format: detectedFormat,
    audio_codec: codec,
    audio_duration_seconds: duration,
    asr_provider: process.env.ASR_PROVIDER ?? "mock",
    diarization_provider: process.env.DIARIZATION_PROVIDER ?? "mock",
    summary_provider: process.env.SUMMARY_PROVIDER ?? "mock"
  };
  if (mediaReporter) await mediaReporter(metadata);

  const normalizedStorageKey = `normalized/${parse(inputPath).name}.wav`;
  await mkdir(join(storageRoot, "normalized"), { recursive: true });
  await report(stageReporter, "normalizing", "Converting audio to mono 16 kHz WAV", 25);
  await normalizeAudio(inputPath, join(storageRoot, normalizedStorageKey), duration);

  await report(stageReporter, "transcribing", "Running ASR provider", 45);
  const words = await mockTranscribe();
  if (words.length > 0) {
    const lastWord = words[words.length - 1];
    const progress = formatAsrProgress(lastWord.end, duration);
    await report(stageReporter, "transcribing", progress.message, progress.percent);
  }

  await report(stageReporter, "diarizing", "Assigning speaker turns", 60);
  await report(stageReporter, "aligning", "Aligning transcript words to speakers", 70);
  const transcript = groupWordsBySpeaker(words);
  await report(stageReporter, "summarizing", "Creating brief summary", 85);
  const summaryProvider = (process.env.SUMMARY_PROVIDER ?? "mock").toLowerCase();
  const summary = summaryProvider === "ollama"
    ? await ollamaSummary(transcript)
    : ["openai", "openai-compatible", "openai_compatible", "lmstudio", "lm-studio"].includes(summaryProvider)
      ? await openAICompatibleSummary(transcript)
      : mockSummary(transcript);

  const finalMetadata: ProcessedResult["metadata"] = {
    runtime: metadata.runtime as string,
    content_type_detected: metadata.content_type_detected as string,
    detected_format: metadata.detected_format as string,
    audio_codec: metadata.audio_codec as string,
    audio_duration_seconds: metadata.audio_duration_seconds as number,
    asr_provider: metadata.asr_provider as string,
    diarization_provider: metadata.diarization_provider as string,
    summary_provider: metadata.summary_provider as string,
    normalized_storage_key: normalizedStorageKey
  };
  return { metadata: finalMetadata, transcript, summary };
}
