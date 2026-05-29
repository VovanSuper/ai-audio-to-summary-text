import { afterEach, describe, expect, test, vi } from "vitest";
import { detectAudioSignature, formatAsrProgress, groupWordsBySpeaker, mockSummary, normalizeSummary, openAICompatibleSummary, orderedPipelineStages, parseJsonObject } from "../src/pipeline.js";

describe("pipeline", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("detectAudioSignature accepts modern audio headers", () => {
    expect(detectAudioSignature(Buffer.from("49443304000000", "hex"))).toBe("mp3");
    expect(detectAudioSignature(Buffer.from("524946460000000057415645666d7420", "hex"))).toBe("wav");
    expect(detectAudioSignature(Buffer.from("664c6143000000", "hex"))).toBe("flac");
    expect(detectAudioSignature(Buffer.from("4f6767530002", "hex"))).toBe("ogg");
    expect(detectAudioSignature(Buffer.from("1a45dfa39f4286", "hex"))).toBe("webm");
    expect(detectAudioSignature(Buffer.from("00000018667479704d344120", "hex"))).toBe("m4a");
  });

  test("detectAudioSignature rejects plain text disguised as audio", () => {
    expect(detectAudioSignature(Buffer.from("not actually audio"))).toBeNull();
  });

  test("groupWordsBySpeaker merges adjacent words", () => {
    const segments = groupWordsBySpeaker([
      { start: 0, end: 0.5, word: "Привет", speaker: "SPEAKER_00" },
      { start: 0.5, end: 1, word: "мир", speaker: "SPEAKER_00" },
      { start: 1.1, end: 1.6, word: "Ответ", speaker: "SPEAKER_01" }
    ]);

    expect(segments).toEqual([
      { speaker: "Speaker 1", start_seconds: 0, end_seconds: 1, text: "Привет мир" },
      { speaker: "Speaker 2", start_seconds: 1.1, end_seconds: 1.6, text: "Ответ" }
    ]);
  });

  test("mockSummary includes Russian transcript text", () => {
    const summary = mockSummary([
      { speaker: "Speaker 1", start_seconds: 0, end_seconds: 2, text: "Мы обсудили запуск." }
    ]);

    expect(summary.title).toBe("Краткое резюме аудиозаписи");
    expect(summary.short_summary).toContain("Мы обсудили запуск");
    expect(summary.speaker_notes[0].speaker).toBe("Speaker 1");
  });

  test("Ollama JSON helpers strip fences and normalize the summary contract", () => {
    const parsed = parseJsonObject(`\`\`\`json
{"title":"T","short_summary":"S","speaker_notes":"single note","action_items":["follow up"]}
\`\`\``);
    const summary = normalizeSummary(parsed, [
      { speaker: "Speaker 1", start_seconds: 0, end_seconds: 1, text: "hello" }
    ]);

    expect(summary.speaker_notes).toEqual([{ speaker: "Speaker 1", note: "single note" }]);
    expect(summary.action_items).toEqual([{ owner: null, action: "follow up", due_date: null }]);
    expect(summary.key_points).toEqual([]);
  });

  test("summary JSON parser repairs truncated object strings", () => {
    const parsed = parseJsonObject("{\"title\":\"T\",\"short_summary\":\"This response stopped in the middle of a string");

    expect(parsed.title).toBe("T");
    expect(parsed.short_summary).toBe("This response stopped in the middle of a string");
    expect(parsed.warnings).toContain("Summary JSON response was truncated and repaired.");
  });

  test("formatAsrProgress reports elapsed time without completed audio", () => {
    expect(formatAsrProgress(0, 5298, 120)).toEqual({
      message: "Transcribing audio (2.0 min elapsed, 0.0 / 88.3 min recognized)",
      percent: 45
    });
  });

  test("summary JSON parser repairs unescaped quotes inside strings", () => {
    const parsed = parseJsonObject(`
{
  "title": "T",
  "short_summary": "S",
  "key_points": [
    "**Учет запасов:** В настоящее время учет ведется по принципу "ручного труда", где данные вводятся вручную.",
    "**Проблемы интеграции:** Данные часто "перебиваются" или копируются вручную."
  ],
  "speaker_notes": "Выявлена тенденция к критике текущих "костыльных" решений в IT.",
  "warnings": []
}
`);

    expect((parsed.key_points as string[])[0]).toMatch(/"ручного труда", где данные вводятся вручную\.$/);
    expect((parsed.key_points as string[])[1]).toMatch(/"перебиваются" или копируются вручную\.$/);
    expect(parsed.speaker_notes).toMatch(/текущих "костыльных" решений в IT\.$/);
    expect(parsed.warnings).toContain("Summary JSON response contained unescaped quotes and was repaired.");
  });

  test("OpenAI-compatible summary uses LM Studio chat completions", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubEnv("LLM_BASE_URL", "http://host.docker.internal:1234");
    vi.stubEnv("LLM_MODEL", "google/gemma-4-e4b");
    vi.stubEnv("LMSTUDIO_BASE_URL", "http://lmstudio:1234");
    vi.stubEnv("LMSTUDIO_MODEL", "lmstudio-model");
    vi.stubEnv("SUMMARY_PROVIDER", "lmstudio");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({
        choices: [{ message: { content: "{\"title\":\"T\",\"short_summary\":\"S\",\"speaker_notes\":[]}" } }]
      }), { status: 200, headers: { "content-type": "application/json" } });
    });

    const summary = await openAICompatibleSummary([
      { speaker: "Speaker 1", start_seconds: 0, end_seconds: 1, text: "hello" }
    ]);

    expect(calls[0].url).toBe("http://lmstudio:1234/v1/chat/completions");
    expect(calls[0].body.model).toBe("lmstudio-model");
    expect(calls[0].body.max_tokens).toBe(2000);
    const responseFormat = calls[0].body.response_format as {
      type: string;
      json_schema: { name: string; schema: { properties: { key_points: { maxItems: number } } } };
    };
    expect(responseFormat.type).toBe("json_schema");
    expect(responseFormat.json_schema.name).toBe("audio_summary");
    expect(responseFormat.json_schema.schema.properties.key_points.maxItems).toBe(8);
    expect(summary.title).toBe("T");
  });

  test("OpenAI-compatible summary retries once after invalid JSON", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubEnv("SUMMARY_PROVIDER", "lmstudio");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      const content = calls.length === 1
        ? "not json"
        : "{\"title\":\"T\",\"short_summary\":\"S\",\"speaker_notes\":[]}";
      return new Response(JSON.stringify({
        choices: [{ message: { content } }]
      }), { status: 200, headers: { "content-type": "application/json" } });
    });

    const summary = await openAICompatibleSummary([
      { speaker: "Speaker 1", start_seconds: 0, end_seconds: 1, text: "hello" }
    ]);

    expect(calls).toHaveLength(2);
    expect(calls[1].body.messages).toEqual([
      expect.objectContaining({
        content: expect.stringContaining("Previous summary response was invalid JSON")
      })
    ]);
    expect(summary.title).toBe("T");
  });

  test("orderedPipelineStages exposes UI-visible worker progress", () => {
    expect(orderedPipelineStages).toEqual([
      "validating",
      "normalizing",
      "transcribing",
      "diarizing",
      "aligning",
      "summarizing"
    ]);
  });
});
