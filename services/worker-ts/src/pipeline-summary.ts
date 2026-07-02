import type { TranscriptSegment } from "./pipeline-contracts";

const summaryJsonRepairedWarning = "Summary JSON response was truncated and repaired.";
const summaryJsonUnescapedQuotesRepairedWarning = "Summary JSON response contained unescaped quotes and was repaired.";
const summaryResponseJsonSchema = {
  name: "audio_summary",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: [
      "title",
      "short_summary",
      "key_points",
      "decisions",
      "action_items",
      "open_questions",
      "speaker_notes",
      "warnings"
    ],
    properties: {
      title: { type: "string", maxLength: 140 },
      short_summary: { type: "string", maxLength: 1200 },
      key_points: { type: "array", maxItems: 8, items: { type: "string", maxLength: 300 } },
      decisions: { type: "array", maxItems: 6, items: { type: "string", maxLength: 300 } },
      action_items: {
        type: "array",
        maxItems: 8,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["owner", "action", "due_date"],
          properties: {
            owner: { type: ["string", "null"], maxLength: 80 },
            action: { type: "string", maxLength: 240 },
            due_date: { type: ["string", "null"], maxLength: 40 }
          }
        }
      },
      open_questions: { type: "array", maxItems: 6, items: { type: "string", maxLength: 300 } },
      speaker_notes: {
        type: "array",
        maxItems: 8,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["speaker", "note"],
          properties: {
            speaker: { type: "string", maxLength: 80 },
            note: { type: "string", maxLength: 300 }
          }
        }
      },
      warnings: { type: "array", maxItems: 5, items: { type: "string", maxLength: 240 } }
    }
  }
};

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

function summaryResponseFormatPayload(responseFormat: string): Record<string, unknown> {
  if (responseFormat === "json_schema") {
    return { type: "json_schema", json_schema: summaryResponseJsonSchema };
  }
  return { type: responseFormat };
}

export async function ollamaSummary(transcript: TranscriptSegment[]) {
  const baseUrl = firstEnv(["OLLAMA_BASE_URL", "LLM_BASE_URL"], "http://ollama:11434").replace(/\/$/, "");
  const model = firstEnv(["OLLAMA_MODEL", "LLM_MODEL"], "qwen3.5:4b");
  const timeoutSeconds = Number(process.env.SUMMARY_TIMEOUT_SECONDS ?? "600");
  const numPredict = Number(process.env.SUMMARY_NUM_PREDICT ?? "900");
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
    const data = (await response.json()) as { message: { content: string } };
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
  const isLmStudio = summaryProvider === "lmstudio" || summaryProvider === "lm-studio";
  const baseUrl = (isLmStudio
    ? firstEnv(["LMSTUDIO_BASE_URL", "OPENAI_COMPAT_BASE_URL", "LLM_BASE_URL"], "http://host.docker.internal:1234")
    : firstEnv(["OPENAI_COMPAT_BASE_URL", "LLM_BASE_URL"], "http://host.docker.internal:1234")
  ).replace(/\/$/, "");
  const model = isLmStudio
    ? firstEnv(["LMSTUDIO_MODEL", "OPENAI_COMPAT_MODEL", "LLM_MODEL"], "lmstudio-community/gemma-2-9b-it")
    : firstEnv(["OPENAI_COMPAT_MODEL", "LLM_MODEL"], "local-model");
  const timeoutSeconds = Number(process.env.SUMMARY_TIMEOUT_SECONDS ?? "600");
  const numPredict = Number(process.env.SUMMARY_NUM_PREDICT ?? "2000");
  const temperature = Number(process.env.SUMMARY_TEMPERATURE ?? "0.1");
  let responseFormat = firstEnv(["OPENAI_COMPAT_RESPONSE_FORMAT", "SUMMARY_RESPONSE_FORMAT"], "").trim().toLowerCase();
  if (isLmStudio && !responseFormat) {
    responseFormat = "json_schema";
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
      payload.response_format = summaryResponseFormatPayload(responseFormat);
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
    const data = (await response.json()) as { choices: Array<{ message: { content: string } }> };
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
