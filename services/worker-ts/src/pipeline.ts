import { execFile } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const storageRoot = process.env.STORAGE_ROOT ?? "/data";
const maxAudioSeconds = Number(process.env.MAX_AUDIO_SECONDS ?? 7200);
const summaryJsonRepairedWarning = "Summary JSON response was truncated and repaired.";
const summaryJsonUnescapedQuotesRepairedWarning = "Summary JSON response contained unescaped quotes and was repaired.";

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

export const orderedPipelineStages: PipelineStage[] = [
  "validating",
  "normalizing",
  "transcribing",
  "diarizing",
  "aligning",
  "summarizing"
];

export function detectAudioSignature(header: Buffer): string | null {
  if (header.subarray(0, 3).equals(Buffer.from("ID3")) || ["fffb", "fff3", "fff2"].includes(header.subarray(0, 2).toString("hex"))) {
    return "mp3";
  }
  if (header.subarray(0, 4).equals(Buffer.from("RIFF")) && header.subarray(8, 12).equals(Buffer.from("WAVE"))) {
    return "wav";
  }
  if (header.subarray(0, 4).equals(Buffer.from("fLaC"))) return "flac";
  if (header.subarray(0, 4).equals(Buffer.from("OggS"))) return "ogg";
  if (header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return "webm";
  if (header.length >= 12 && header.subarray(4, 8).equals(Buffer.from("ftyp"))) {
    const brand = header.subarray(8, 12).toString("latin1");
    if (["M4A ", "isom", "mp42", "mp41"].includes(brand)) return "m4a";
  }
  return null;
}

async function ffprobe(inputPath: string): Promise<Record<string, any>> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    inputPath
  ]);
  return JSON.parse(stdout);
}

function validateProbe(probe: Record<string, any>): { duration: number; detectedFormat: string; codec: string } {
  const audioStreams = (probe.streams ?? []).filter((stream: any) => stream.codec_type === "audio");
  if (audioStreams.length === 0) throw new Error("NOT_AUDIO");
  const duration = Number(probe.format?.duration ?? audioStreams[0].duration ?? 0);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("NOT_AUDIO");
  if (duration > maxAudioSeconds) throw new Error("AUDIO_DURATION_TOO_LONG");
  return {
    duration,
    detectedFormat: probe.format?.format_name ?? "unknown",
    codec: audioStreams[0].codec_name ?? "unknown"
  };
}

async function normalizeAudio(inputPath: string, outputPath: string): Promise<void> {
  await execFileAsync("ffmpeg", [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-i",
    inputPath,
    "-vn",
    "-ac",
    "1",
    "-ar",
    "16000",
    "-f",
    "wav",
    outputPath
  ]);
}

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

async function mockTranscribe(): Promise<Word[]> {
  return [
    { start: 0, end: 0.8, word: "Это", speaker: "SPEAKER_00" },
    { start: 0.8, end: 1.8, word: "тестовая", speaker: "SPEAKER_00" },
    { start: 1.8, end: 3, word: "расшифровка", speaker: "SPEAKER_00" },
    { start: 3, end: 4, word: "русского", speaker: "SPEAKER_01" },
    { start: 4, end: 5, word: "аудио", speaker: "SPEAKER_01" }
  ];
}

export function mockSummary(transcript: TranscriptSegment[]) {
  const joined = transcript.map((segment) => segment.text).join(" ").trim();
  const speakers = [...new Set(transcript.map((segment) => segment.speaker))].sort();
  return {
    title: "Краткое резюме аудиозаписи",
    short_summary: joined.slice(0, 700) || "Расшифровка не содержит распознанного текста.",
    key_points: joined ? [joined.slice(0, 180)] : [],
    decisions: [],
    action_items: [],
    open_questions: [],
    speaker_notes: speakers.map((speaker) => ({ speaker, note: "Участвовал в разговоре." })),
    warnings: ["Использован mock-провайдер вместо реальной модели."]
  };
}

function summaryPrompt(transcript: TranscriptSegment[]) {
  return (
    "/no_think\n" +
    "Return plain JSON only. Do not wrap the JSON in Markdown code fences.\n" +
    "Ты анализируешь русскую расшифровку аудио. Верни только JSON с полями title, short_summary, key_points, decisions, action_items, open_questions, speaker_notes, warnings.\n\n" +
    JSON.stringify(transcript)
  );
}

function summaryRetryPrompt(transcript: TranscriptSegment[], parseError: string) {
  return (
    summaryPrompt(transcript) +
    "\n\nPrevious summary response was invalid JSON. " +
    `Parser error: ${parseError.slice(0, 500)}. ` +
    "Return one complete JSON object only, with all strings closed and no trailing commentary."
  );
}

function firstEnv(names: string[], defaultValue: string): string {
  for (const name of names) {
    const value = process.env[name];
    if (value) return value;
  }
  return defaultValue;
}

async function ollamaSummary(transcript: TranscriptSegment[]) {
  const baseUrl = firstEnv(["OLLAMA_BASE_URL", "LLM_BASE_URL"], "http://ollama:11434").replace(/\/$/, "");
  const model = firstEnv(["OLLAMA_MODEL", "LLM_MODEL"], "qwen3.5:4b");
  const timeoutSeconds = Number(process.env.SUMMARY_TIMEOUT_SECONDS ?? "600");
  const numPredict = Number(process.env.SUMMARY_NUM_PREDICT ?? "2000");
  const temperature = Number(process.env.SUMMARY_TEMPERATURE ?? "0.1");
  const maxAttempts = Math.max(1, Number(process.env.SUMMARY_JSON_RETRY_ATTEMPTS ?? "2"));
  let parseError = "";
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const prompt = attempt === 0 ? summaryPrompt(transcript) : summaryRetryPrompt(transcript, parseError);
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(timeoutSeconds * 1000),
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: prompt }],
          stream: false,
          format: "json",
          think: false,
          options: {
            temperature,
            num_predict: numPredict
          }
        })
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Ollama summary failed to connect to ${baseUrl}. ` +
        "Ensure Ollama is running and, for Docker access to host Ollama, start it with OLLAMA_HOST=0.0.0.0:11434. " +
        `Original error: ${message}`
      );
    }
    if (!response.ok) throw new Error(`Ollama failed (${response.status}) for model ${model}: ${(await response.text()).slice(0, 1000)}`);
    const data = await response.json();
    try {
      return normalizeSummary(parseJsonObject(data.message.content), transcript);
    } catch (err) {
      parseError = err instanceof Error ? err.message : String(err);
      if (!parseError.startsWith("Summary response was not valid JSON") || attempt + 1 >= maxAttempts) throw err;
    }
  }
  throw new Error("Ollama summary did not return a parseable JSON response.");
}

export async function openAICompatibleSummary(transcript: TranscriptSegment[]) {
  const summaryProvider = (process.env.SUMMARY_PROVIDER ?? "openai-compatible").toLowerCase();
  const baseUrl = (summaryProvider === "lmstudio" || summaryProvider === "lm-studio"
    ? firstEnv(["LMSTUDIO_BASE_URL", "OPENAI_COMPAT_BASE_URL", "LLM_BASE_URL"], "http://host.docker.internal:1234")
    : firstEnv(["OPENAI_COMPAT_BASE_URL", "LLM_BASE_URL"], "http://host.docker.internal:1234")
  ).replace(/\/$/, "");
  const model = summaryProvider === "lmstudio" || summaryProvider === "lm-studio"
    ? firstEnv(["LMSTUDIO_MODEL", "OPENAI_COMPAT_MODEL", "LLM_MODEL"], "google/gemma-4-e4b")
    : firstEnv(["OPENAI_COMPAT_MODEL", "LLM_MODEL"], "local-model");
  const timeoutSeconds = Number(process.env.SUMMARY_TIMEOUT_SECONDS ?? "600");
  const numPredict = Number(process.env.SUMMARY_NUM_PREDICT ?? "2000");
  const temperature = Number(process.env.SUMMARY_TEMPERATURE ?? "0.1");
  let responseFormat = firstEnv(["OPENAI_COMPAT_RESPONSE_FORMAT", "SUMMARY_RESPONSE_FORMAT"], "");
  if ((summaryProvider === "lmstudio" || summaryProvider === "lm-studio") && !responseFormat) {
    responseFormat = "text";
  }
  const maxAttempts = Math.max(1, Number(process.env.SUMMARY_JSON_RETRY_ATTEMPTS ?? "2"));
  let parseError = "";
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const prompt = attempt === 0 ? summaryPrompt(transcript) : summaryRetryPrompt(transcript, parseError);
    const payload: Record<string, unknown> = {
      model,
      messages: [{ role: "user", content: prompt }],
      temperature,
      max_tokens: numPredict,
      stream: false
    };
    if (responseFormat) {
      payload.response_format = { type: responseFormat };
    }
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(timeoutSeconds * 1000),
        body: JSON.stringify(payload)
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(
        `OpenAI-compatible summary failed to connect to ${baseUrl}. ` +
        `Ensure LM Studio server is running and reachable from Docker. Original error: ${message}`
      );
    }
    if (!response.ok) throw new Error(`OpenAI-compatible summary failed (${response.status}) for model ${model}: ${(await response.text()).slice(0, 1000)}`);
    const data = await response.json();
    try {
      return normalizeSummary(parseJsonObject(data.choices[0].message.content), transcript);
    } catch (err) {
      parseError = err instanceof Error ? err.message : String(err);
      if (!parseError.startsWith("Summary response was not valid JSON") || attempt + 1 >= maxAttempts) throw err;
    }
  }
  throw new Error("OpenAI-compatible summary did not return a parseable JSON response.");
}

export function parseJsonObject(content: string): Record<string, unknown> {
  let text = content.trim();
  if (text.startsWith("```")) {
    const lines = text.split(/\r?\n/);
    if (lines[0]?.trimStart().startsWith("```")) lines.shift();
    if (lines.at(-1)?.trim().startsWith("```")) lines.pop();
    text = lines.join("\n").trim();
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch (err) {
    const repaired = repairTruncatedJsonObject(text);
    if (repaired) {
      try {
        const parsed = JSON.parse(repaired);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          addSummaryWarning(parsed as Record<string, unknown>, summaryJsonRepairedWarning);
          return parsed;
        }
      } catch {
        // Fall through to extracting an embedded complete object.
      }
    }
    const quoteRepaired = repairUnescapedJsonStringQuotes(text);
    if (quoteRepaired) {
      try {
        const parsed = JSON.parse(quoteRepaired);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          addSummaryWarning(parsed as Record<string, unknown>, summaryJsonUnescapedQuotesRepairedWarning);
          return parsed;
        }
      } catch {
        // Fall through to extracting an embedded complete object.
      }
    }
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const embedded = text.slice(start, end + 1);
      try {
        const parsed = JSON.parse(embedded);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      } catch {
        const embeddedQuoteRepaired = repairUnescapedJsonStringQuotes(embedded);
        if (embeddedQuoteRepaired) {
          const parsed = JSON.parse(embeddedQuoteRepaired);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            addSummaryWarning(parsed as Record<string, unknown>, summaryJsonUnescapedQuotesRepairedWarning);
            return parsed;
          }
        }
      }
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Summary response was not valid JSON: ${message}`);
  }
  throw new Error("Summary response must be a JSON object");
}

function repairTruncatedJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  const source = text.slice(start).trimEnd();
  if (!source) return null;

  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const char of source) {
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") inString = true;
    else if (char === "{") stack.push("}");
    else if (char === "[") stack.push("]");
    else if (char === "}" || char === "]") {
      if (stack.at(-1) !== char) return null;
      stack.pop();
    }
  }

  let repaired = escaped ? source.slice(0, -1) : source;
  if (inString) repaired += "\"";
  while (stack.length > 0) {
    repaired = removeTrailingComma(repaired);
    repaired += stack.pop();
  }
  return repaired === source ? null : repaired;
}

function removeTrailingComma(text: string): string {
  let index = text.length - 1;
  while (index >= 0 && /\s/.test(text[index])) index -= 1;
  if (index >= 0 && text[index] === ",") return text.slice(0, index) + text.slice(index + 1);
  return text;
}

type JsonRepairContext = { type: "object" | "array"; expect: string };

function repairUnescapedJsonStringQuotes(text: string): string | null {
  const repaired: string[] = [];
  const stack: JsonRepairContext[] = [];
  let inString = false;
  let escaped = false;
  let stringContext: "key" | "value" = "value";
  let changed = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        repaired.push(char);
        escaped = false;
        continue;
      }
      if (char === "\\") {
        repaired.push(char);
        escaped = true;
        continue;
      }
      if (char === "\"") {
        if (isJsonStringClosingQuote(text, index, stringContext, stack)) {
          repaired.push(char);
          inString = false;
          if (stringContext === "key") {
            const current = stack.at(-1);
            if (current) current.expect = "colon";
          } else {
            markJsonValueComplete(stack);
          }
        } else {
          repaired.push("\\\"");
          changed = true;
        }
        continue;
      }
      repaired.push(char);
      continue;
    }

    repaired.push(char);
    if (char === "\"") {
      inString = true;
      escaped = false;
      const current = stack.at(-1);
      stringContext = current?.type === "object" && ["key", "key_or_end"].includes(current.expect) ? "key" : "value";
    } else if (char === "{") {
      stack.push({ type: "object", expect: "key_or_end" });
    } else if (char === "[") {
      stack.push({ type: "array", expect: "value_or_end" });
    } else if (char === ":") {
      const current = stack.at(-1);
      if (current?.type === "object" && current.expect === "colon") current.expect = "value";
    } else if (char === ",") {
      const current = stack.at(-1);
      if (current) current.expect = current.type === "object" ? "key" : "value";
    } else if (char === "}") {
      const current = stack.at(-1);
      if (current?.type === "object") {
        stack.pop();
        markJsonValueComplete(stack);
      }
    } else if (char === "]") {
      const current = stack.at(-1);
      if (current?.type === "array") {
        stack.pop();
        markJsonValueComplete(stack);
      }
    }
  }

  return changed ? repaired.join("") : null;
}

function isJsonStringClosingQuote(text: string, quoteIndex: number, stringContext: "key" | "value", stack: JsonRepairContext[]): boolean {
  const nextIndex = nextNonWhitespaceIndex(text, quoteIndex + 1);
  if (nextIndex >= text.length) return true;
  const nextChar = text[nextIndex];
  if (stringContext === "key") return nextChar === ":";

  const current = stack.at(-1);
  if (!current) return [",", "}", "]"].includes(nextChar);
  if (current.type === "object") {
    if (nextChar === "}") return true;
    if (nextChar === ",") {
      const afterComma = nextNonWhitespaceIndex(text, nextIndex + 1);
      return afterComma >= text.length || ["\"", "}"].includes(text[afterComma]);
    }
    return false;
  }
  if (nextChar === "]") return true;
  if (nextChar === ",") {
    const afterComma = nextNonWhitespaceIndex(text, nextIndex + 1);
    return afterComma >= text.length || ["\"", "{", "[", "]", "-", "t", "f", "n"].includes(text[afterComma]) || /\d/.test(text[afterComma]);
  }
  return false;
}

function nextNonWhitespaceIndex(text: string, start: number): number {
  let index = start;
  while (index < text.length && /\s/.test(text[index])) index += 1;
  return index;
}

function markJsonValueComplete(stack: JsonRepairContext[]): void {
  const current = stack.at(-1);
  if (!current) return;
  if (current.type === "object" && current.expect === "value") current.expect = "comma_or_end";
  else if (current.type === "array" && ["value", "value_or_end"].includes(current.expect)) current.expect = "comma_or_end";
}

function addSummaryWarning(parsed: Record<string, unknown>, warning: string): void {
  const warnings = parsed.warnings;
  if (Array.isArray(warnings)) {
    if (!warnings.includes(warning)) warnings.push(warning);
  } else if (typeof warnings === "string" && warnings.trim()) {
    parsed.warnings = [warnings.trim(), warning];
  } else {
    parsed.warnings = [warning];
  }
}

export function normalizeSummary(summary: Record<string, unknown>, transcript: TranscriptSegment[]): Record<string, unknown> {
  const transcriptText = transcript.map((segment) => segment.text).join(" ").trim();
  const speakers = [...new Set(transcript.map((segment) => segment.speaker))].sort();
  return {
    title: asText(summary.title, "Audio summary"),
    short_summary: asText(summary.short_summary, transcriptText.slice(0, 700) || "No recognized transcript text."),
    key_points: asTextList(summary.key_points),
    decisions: asTextList(summary.decisions),
    action_items: normalizeActionItems(summary.action_items),
    open_questions: asTextList(summary.open_questions),
    speaker_notes: normalizeSpeakerNotes(summary.speaker_notes, speakers),
    warnings: asTextList(summary.warnings)
  };
}

function asText(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function asTextList(value: unknown): string[] {
  const items = typeof value === "string" ? [value] : value;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    if (typeof item === "string" && item.trim()) return [item.trim()];
    if (item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      const text = record.text ?? record.summary ?? record.decision ?? record.question ?? record.warning;
      if (typeof text === "string" && text.trim()) return [text.trim()];
    }
    return [];
  });
}

function normalizeActionItems(value: unknown): Array<{ owner: string | null; action: string; due_date: string | null }> {
  const items = typeof value === "string" ? [{ action: value }] : value;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    if (typeof item === "string") {
      const action = item.trim();
      return action ? [{ owner: null, action, due_date: null }] : [];
    }
    if (item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      const action = asText(record.action ?? record.task, "");
      if (!action) return [];
      return [{
        owner: typeof record.owner === "string" ? record.owner : null,
        action,
        due_date: typeof record.due_date === "string" ? record.due_date : null
      }];
    }
    return [];
  });
}

function normalizeSpeakerNotes(value: unknown, speakers: string[]): Array<{ speaker: string; note: string }> {
  let items: unknown = value;
  if (typeof value === "string") {
    items = speakers.map((speaker) => ({ speaker, note: value }));
  } else if (value && typeof value === "object" && !Array.isArray(value)) {
    items = [value];
  }
  if (!Array.isArray(items)) return [];
  return items.flatMap((item, index) => {
    if (typeof item === "string") {
      const note = item.trim();
      const speaker = speakers[index] ?? `Speaker ${index + 1}`;
      return note ? [{ speaker, note }] : [];
    }
    if (item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      const speaker = asText(record.speaker, speakers[index] ?? `Speaker ${index + 1}`);
      const note = asText(record.note ?? record.summary, "");
      return note ? [{ speaker, note }] : [];
    }
    return [];
  });
}

async function report(stageReporter: StageReporter | undefined, stage: PipelineStage, message: string, progressPercent?: number): Promise<void> {
  if (stageReporter) await stageReporter(stage, message, progressPercent);
}

export async function processAudio(
  storageKey: string,
  stageReporter?: StageReporter,
  mediaReporter?: MediaReporter
): Promise<ProcessedResult> {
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
  await normalizeAudio(inputPath, join(storageRoot, normalizedStorageKey));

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
