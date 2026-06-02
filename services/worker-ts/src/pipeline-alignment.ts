import type { TranscriptSegment, Word } from "./pipeline-contracts.js";
export { formatAsrProgress } from "./pipeline-progress.js";

function normalizeSpeaker(raw: string): string {
  if (raw.startsWith("SPEAKER_")) return `Speaker ${Number(raw.split("_").at(-1)) + 1}`;
  return raw || "Unknown Speaker";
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
