import type { TranscriptSegment, Word } from "./pipeline-contracts.js";

function normalizeSpeaker(raw: string): string {
  if (raw.startsWith("SPEAKER_")) return `Speaker ${Number(raw.split("_").at(-1)) + 1}`;
  return raw || "Unknown Speaker";
}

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

export function groupWordsBySpeaker(words: Word[]): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  let current: TranscriptSegment | null = null;
  for (const word of words) {
    const speaker = normalizeSpeaker(word.speaker);
    const text = word.word.trim();
    if (!text) continue;
    if (current !== null && current.speaker === speaker) {
      current.end_seconds = word.end;
      current.text = `${current.text} ${text}`;
    } else {
      if (current) segments.push(current);
      current = { speaker, start_seconds: word.start, end_seconds: word.end, text };
    }
  }
  if (current) segments.push(current);
  return segments;
}
