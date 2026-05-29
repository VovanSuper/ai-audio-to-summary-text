import type { PipelineStage, StageReporter } from "./pipeline-contracts.js";

export const orderedPipelineStages: PipelineStage[] = [
  "validating",
  "normalizing",
  "transcribing",
  "diarizing",
  "aligning",
  "summarizing"
];

export function formatAsrProgress(completedSeconds: number, durationSeconds: number, elapsedSeconds?: number): { message: string; percent: number } {
  const boundedCompleted = Math.min(Math.max(completedSeconds, 0), durationSeconds);
  const percent = durationSeconds > 0
    ? Math.min(59, Math.max(45, Math.trunc(45 + (boundedCompleted / durationSeconds) * 14)))
    : 45;
  if (elapsedSeconds === undefined) {
    return {
      message: `Transcribing audio (${(boundedCompleted / 60).toFixed(1)} / ${(durationSeconds / 60).toFixed(1)} min)`,
      percent
    };
  }
  return {
    message: `Transcribing audio (${(elapsedSeconds / 60).toFixed(1)} min elapsed, ${(boundedCompleted / 60).toFixed(1)} / ${(durationSeconds / 60).toFixed(1)} min recognized)`,
    percent
  };
}

export async function report(stageReporter: StageReporter | undefined, stage: PipelineStage, message: string, progressPercent?: number): Promise<void> {
  if (stageReporter) await stageReporter(stage, message, progressPercent);
}
