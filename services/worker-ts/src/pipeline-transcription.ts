import type { Word } from "./pipeline-contracts.js";

export async function mockTranscribe(): Promise<Word[]> {
  return [
    { start: 0, end: 0.8, word: "Это", speaker: "SPEAKER_00" },
    { start: 0.8, end: 1.8, word: "тестовая", speaker: "SPEAKER_00" },
    { start: 1.8, end: 3, word: "расшифровка", speaker: "SPEAKER_00" },
    { start: 3, end: 4, word: "русского", speaker: "SPEAKER_01" },
    { start: 4, end: 5, word: "аудио", speaker: "SPEAKER_01" }
  ];
}
