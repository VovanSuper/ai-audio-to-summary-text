import json
import os
from typing import Any

import httpx


SUMMARY_JSON_REPAIRED_WARNING = "Summary JSON response was truncated and repaired."
SUMMARY_JSON_UNESCAPED_QUOTES_REPAIRED_WARNING = "Summary JSON response contained unescaped quotes and was repaired."
SUMMARY_RESPONSE_JSON_SCHEMA: dict[str, Any] = {
    "name": "audio_summary",
    "strict": True,
    "schema": {
        "type": "object",
        "additionalProperties": False,
        "required": [
            "title",
            "short_summary",
            "key_points",
            "decisions",
            "action_items",
            "open_questions",
            "speaker_notes",
            "warnings",
        ],
        "properties": {
            "title": {"type": "string", "maxLength": 140},
            "short_summary": {"type": "string", "maxLength": 1200},
            "key_points": {"type": "array", "maxItems": 8, "items": {"type": "string", "maxLength": 300}},
            "decisions": {"type": "array", "maxItems": 6, "items": {"type": "string", "maxLength": 300}},
            "action_items": {
                "type": "array",
                "maxItems": 8,
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["owner", "action", "due_date"],
                    "properties": {
                        "owner": {"type": ["string", "null"], "maxLength": 80},
                        "action": {"type": "string", "maxLength": 240},
                        "due_date": {"type": ["string", "null"], "maxLength": 40},
                    },
                },
            },
            "open_questions": {"type": "array", "maxItems": 6, "items": {"type": "string", "maxLength": 300}},
            "speaker_notes": {
                "type": "array",
                "maxItems": 8,
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["speaker", "note"],
                    "properties": {
                        "speaker": {"type": "string", "maxLength": 80},
                        "note": {"type": "string", "maxLength": 300},
                    },
                },
            },
            "warnings": {"type": "array", "maxItems": 5, "items": {"type": "string", "maxLength": 240}},
        },
    },
}

def mock_summary(transcript: list[dict[str, Any]]) -> dict[str, Any]:
    joined = " ".join(segment["text"] for segment in transcript).strip()
    speakers = sorted({segment["speaker"] for segment in transcript})
    return {
        "title": "Краткое резюме аудиозаписи",
        "short_summary": joined[:700] or "Расшифровка не содержит распознанного текста.",
        "key_points": [joined[:180]] if joined else [],
        "decisions": [],
        "action_items": [],
        "open_questions": [],
        "speaker_notes": [{"speaker": speaker, "note": "Участвовал в разговоре."} for speaker in speakers],
        "warnings": ["Использован mock-провайдер вместо реальной модели."],
    }


def summary_prompt(transcript: list[dict[str, Any]]) -> str:
    return (
        "/no_think\n"
        "Return plain JSON only. Do not wrap the JSON in Markdown code fences.\n"
        "Ты анализируешь русскую расшифровку аудио. Верни только JSON с полями "
        "title, short_summary, key_points, decisions, action_items, open_questions, "
        "speaker_notes, warnings.\n\n"
        f"Transcript:\n{json.dumps(transcript, ensure_ascii=False)}"
    )


def summary_retry_prompt(transcript: list[dict[str, Any]], parse_error: str) -> str:
    return (
        summary_prompt(transcript)
        + "\n\nPrevious summary response was invalid JSON. "
        + f"Parser error: {parse_error[:500]}. "
        + "Return one complete JSON object only, with all strings closed and no trailing commentary."
    )


def first_env(*names: str, default: str) -> str:
    for name in names:
        value = os.getenv(name)
        if value:
            return value
    return default


def summary_response_format_payload(response_format: str) -> dict[str, Any]:
    if response_format == "json_schema":
        return {"type": "json_schema", "json_schema": SUMMARY_RESPONSE_JSON_SCHEMA}
    return {"type": response_format}


async def ollama_summary(transcript: list[dict[str, Any]]) -> dict[str, Any]:
    base_url = first_env("OLLAMA_BASE_URL", "LLM_BASE_URL", default="http://ollama:11434").rstrip("/")
    model = first_env("OLLAMA_MODEL", "LLM_MODEL", default="qwen3.5:4b")
    timeout_seconds = float(os.getenv("SUMMARY_TIMEOUT_SECONDS", "600"))
    num_predict = int(os.getenv("SUMMARY_NUM_PREDICT", "2000"))
    temperature = float(os.getenv("SUMMARY_TEMPERATURE", "0.1"))
    max_attempts = max(1, int(os.getenv("SUMMARY_JSON_RETRY_ATTEMPTS", "2")))
    parse_error = ""
    async with httpx.AsyncClient(timeout=timeout_seconds) as client:
        for attempt in range(max_attempts):
            prompt = summary_prompt(transcript) if attempt == 0 else summary_retry_prompt(transcript, parse_error)
            try:
                response = await client.post(
                    f"{base_url}/api/chat",
                    json={
                        "model": model,
                        "messages": [{"role": "user", "content": prompt}],
                        "stream": False,
                        "format": "json",
                        "think": False,
                        "options": {
                            "temperature": temperature,
                            "num_predict": num_predict,
                        },
                    },
                )
            except httpx.ConnectError as exc:
                raise RuntimeError(
                    f"Ollama summary failed to connect to {base_url}. "
                    "Ensure Ollama is running and, for Docker access to host Ollama, "
                    "start it with OLLAMA_HOST=0.0.0.0:11434."
                ) from exc
            except httpx.TimeoutException as exc:
                raise RuntimeError(f"Ollama summary timed out after {timeout_seconds:.0f}s for model {model}.") from exc
            if response.status_code >= 400:
                raise RuntimeError(f"Ollama summary failed ({response.status_code}) for model {model}: {response.text[:1000]}")
            content = response.json()["message"]["content"]
            try:
                return normalize_summary(parse_json_object(content), transcript)
            except RuntimeError as exc:
                parse_error = str(exc)
                if not parse_error.startswith("Summary response was not valid JSON") or attempt + 1 >= max_attempts:
                    raise
    raise RuntimeError("Ollama summary did not return a parseable JSON response.")


async def openai_compatible_summary(transcript: list[dict[str, Any]]) -> dict[str, Any]:
    summary_provider = os.getenv("SUMMARY_PROVIDER", "openai-compatible").lower()
    is_lmstudio = summary_provider in {"lmstudio", "lm-studio"}
    if is_lmstudio:
        base_url = first_env("LMSTUDIO_BASE_URL", "OPENAI_COMPAT_BASE_URL", "LLM_BASE_URL", default="http://host.docker.internal:1234").rstrip("/")
        model = first_env("LMSTUDIO_MODEL", "OPENAI_COMPAT_MODEL", "LLM_MODEL", default="lmstudio-community/gemma-2-9b-it")
    else:
        base_url = first_env("OPENAI_COMPAT_BASE_URL", "LLM_BASE_URL", default="http://host.docker.internal:1234").rstrip("/")
        model = first_env("OPENAI_COMPAT_MODEL", "LLM_MODEL", default="local-model")
    timeout_seconds = float(os.getenv("SUMMARY_TIMEOUT_SECONDS", "600"))
    num_predict = int(os.getenv("SUMMARY_NUM_PREDICT", "2000"))
    temperature = float(os.getenv("SUMMARY_TEMPERATURE", "0.1"))
    response_format = first_env("OPENAI_COMPAT_RESPONSE_FORMAT", "SUMMARY_RESPONSE_FORMAT", default="").strip().lower()
    if is_lmstudio and not response_format:
        response_format = "json_schema"
    max_attempts = max(1, int(os.getenv("SUMMARY_JSON_RETRY_ATTEMPTS", "2")))
    parse_error = ""
    async with httpx.AsyncClient(timeout=timeout_seconds) as client:
        for attempt in range(max_attempts):
            prompt = summary_prompt(transcript) if attempt == 0 else summary_retry_prompt(transcript, parse_error)
            payload: dict[str, Any] = {
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "temperature": temperature,
                "max_tokens": num_predict,
                "stream": False,
            }
            if response_format:
                payload["response_format"] = summary_response_format_payload(response_format)
            try:
                response = await client.post(
                    f"{base_url}/v1/chat/completions",
                    json=payload,
                )
            except httpx.ConnectError as exc:
                raise RuntimeError(
                    f"OpenAI-compatible summary failed to connect to {base_url}. "
                    "Ensure LM Studio server is running and reachable from Docker."
                ) from exc
            except httpx.TimeoutException as exc:
                raise RuntimeError(
                    f"OpenAI-compatible summary timed out after {timeout_seconds:.0f}s for model {model} at {base_url}."
                ) from exc
            if response.status_code >= 400:
                raise RuntimeError(
                    f"OpenAI-compatible summary failed ({response.status_code}) for model {model}: {response.text[:1000]}"
                )
            data = response.json()
            content = data["choices"][0]["message"]["content"]
            try:
                return normalize_summary(parse_json_object(content), transcript)
            except RuntimeError as exc:
                parse_error = str(exc)
                if not parse_error.startswith("Summary response was not valid JSON") or attempt + 1 >= max_attempts:
                    raise
    raise RuntimeError("OpenAI-compatible summary did not return a parseable JSON response.")


def parse_json_object(content: str) -> dict[str, Any]:
    text = content.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].lstrip().startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip().startswith("```"):
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        repaired = repair_truncated_json_object(text)
        if repaired:
            try:
                parsed = json.loads(repaired)
                add_summary_warning(parsed, SUMMARY_JSON_REPAIRED_WARNING)
            except json.JSONDecodeError:
                pass
            else:
                if isinstance(parsed, dict):
                    return parsed
        repaired = repair_unescaped_json_string_quotes(text)
        if repaired:
            try:
                parsed = json.loads(repaired)
                add_summary_warning(parsed, SUMMARY_JSON_UNESCAPED_QUOTES_REPAIRED_WARNING)
            except json.JSONDecodeError:
                pass
            else:
                if isinstance(parsed, dict):
                    return parsed
        start = text.find("{")
        end = text.rfind("}")
        if start < 0 or end <= start:
            raise RuntimeError(f"Summary response was not valid JSON: {exc}") from exc
        try:
            parsed = json.loads(text[start : end + 1])
        except json.JSONDecodeError as nested_exc:
            repaired = repair_unescaped_json_string_quotes(text[start : end + 1])
            if repaired:
                try:
                    parsed = json.loads(repaired)
                    add_summary_warning(parsed, SUMMARY_JSON_UNESCAPED_QUOTES_REPAIRED_WARNING)
                except json.JSONDecodeError:
                    pass
                else:
                    if isinstance(parsed, dict):
                        return parsed
            raise RuntimeError(f"Summary response was not valid JSON: {nested_exc}") from nested_exc
    if not isinstance(parsed, dict):
        raise RuntimeError("Summary response must be a JSON object")
    return parsed


def repair_truncated_json_object(text: str) -> str | None:
    start = text.find("{")
    if start < 0:
        return None
    source = text[start:].rstrip()
    if not source:
        return None

    stack: list[str] = []
    in_string = False
    escaped = False
    for char in source:
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
        elif char == "{":
            stack.append("}")
        elif char == "[":
            stack.append("]")
        elif char in {"}", "]"}:
            if not stack or stack[-1] != char:
                return None
            stack.pop()

    repaired = source[:-1] if escaped else source
    if in_string:
        repaired += '"'
    while stack:
        repaired = remove_trailing_comma(repaired)
        repaired += stack.pop()
    return repaired if repaired != source else None


def remove_trailing_comma(text: str) -> str:
    index = len(text) - 1
    while index >= 0 and text[index].isspace():
        index -= 1
    if index >= 0 and text[index] == ",":
        return text[:index] + text[index + 1 :]
    return text


def repair_unescaped_json_string_quotes(text: str) -> str | None:
    repaired: list[str] = []
    stack: list[dict[str, str]] = []
    in_string = False
    escaped = False
    string_context = "value"
    changed = False

    for index, char in enumerate(text):
        if in_string:
            if escaped:
                repaired.append(char)
                escaped = False
                continue
            if char == "\\":
                repaired.append(char)
                escaped = True
                continue
            if char == '"':
                if is_json_string_closing_quote(text, index, string_context, stack):
                    repaired.append(char)
                    in_string = False
                    if string_context == "key":
                        if stack:
                            stack[-1]["expect"] = "colon"
                    else:
                        mark_json_value_complete(stack)
                else:
                    repaired.append('\\"')
                    changed = True
                continue
            repaired.append(char)
            continue

        repaired.append(char)
        if char == '"':
            in_string = True
            escaped = False
            current = stack[-1] if stack else None
            string_context = "key" if current and current["type"] == "object" and current["expect"] in {"key", "key_or_end"} else "value"
        elif char == "{":
            stack.append({"type": "object", "expect": "key_or_end"})
        elif char == "[":
            stack.append({"type": "array", "expect": "value_or_end"})
        elif char == ":":
            if stack and stack[-1]["type"] == "object" and stack[-1]["expect"] == "colon":
                stack[-1]["expect"] = "value"
        elif char == ",":
            if stack:
                stack[-1]["expect"] = "key" if stack[-1]["type"] == "object" else "value"
        elif char == "}" and stack and stack[-1]["type"] == "object":
            stack.pop()
            mark_json_value_complete(stack)
        elif char == "]" and stack and stack[-1]["type"] == "array":
            stack.pop()
            mark_json_value_complete(stack)

    return "".join(repaired) if changed else None


def is_json_string_closing_quote(text: str, quote_index: int, string_context: str, stack: list[dict[str, str]]) -> bool:
    next_index = next_non_whitespace_index(text, quote_index + 1)
    if next_index >= len(text):
        return True
    next_char = text[next_index]
    if string_context == "key":
        return next_char == ":"

    current = stack[-1] if stack else None
    if not current:
        return next_char in {",", "}", "]"} or next_index >= len(text)
    if current["type"] == "object":
        if next_char == "}":
            return True
        if next_char == ",":
            after_comma = next_non_whitespace_index(text, next_index + 1)
            return after_comma >= len(text) or text[after_comma] in {'"', "}"}
        return False
    if next_char == "]":
        return True
    if next_char == ",":
        after_comma = next_non_whitespace_index(text, next_index + 1)
        return after_comma >= len(text) or text[after_comma] in {'"', "{", "[", "]", "-", "t", "f", "n"} or text[after_comma].isdigit()
    return False


def next_non_whitespace_index(text: str, start: int) -> int:
    index = start
    while index < len(text) and text[index].isspace():
        index += 1
    return index


def mark_json_value_complete(stack: list[dict[str, str]]) -> None:
    if not stack:
        return
    current = stack[-1]
    if current["type"] == "object" and current["expect"] == "value":
        current["expect"] = "comma_or_end"
    elif current["type"] == "array" and current["expect"] in {"value", "value_or_end"}:
        current["expect"] = "comma_or_end"


def add_summary_warning(parsed: Any, warning: str) -> None:
    if not isinstance(parsed, dict):
        return
    warnings = parsed.get("warnings")
    if isinstance(warnings, list):
        if warning not in warnings:
            warnings.append(warning)
    elif isinstance(warnings, str) and warnings.strip():
        parsed["warnings"] = [warnings.strip(), warning]
    else:
        parsed["warnings"] = [warning]


def normalize_summary(summary: dict[str, Any], transcript: list[dict[str, Any]]) -> dict[str, Any]:
    transcript_text = " ".join(str(segment.get("text", "")) for segment in transcript).strip()
    speakers = sorted({str(segment.get("speaker", "Speaker")) for segment in transcript})

    return {
        "title": as_text(summary.get("title"), "Audio summary"),
        "short_summary": as_text(summary.get("short_summary"), transcript_text[:700] or "No recognized transcript text."),
        "key_points": as_text_list(summary.get("key_points")),
        "decisions": as_text_list(summary.get("decisions")),
        "action_items": normalize_action_items(summary.get("action_items")),
        "open_questions": as_text_list(summary.get("open_questions")),
        "speaker_notes": normalize_speaker_notes(summary.get("speaker_notes"), speakers),
        "warnings": as_text_list(summary.get("warnings")),
    }


def as_text(value: Any, fallback: str) -> str:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return fallback


def as_text_list(value: Any) -> list[str]:
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        return []
    texts: list[str] = []
    for item in value:
        if isinstance(item, str) and item.strip():
            texts.append(item.strip())
        elif isinstance(item, dict):
            text = item.get("text") or item.get("summary") or item.get("decision") or item.get("question") or item.get("warning")
            if isinstance(text, str) and text.strip():
                texts.append(text.strip())
    return texts


def normalize_action_items(value: Any) -> list[dict[str, str | None]]:
    if isinstance(value, str):
        value = [{"action": value}]
    if not isinstance(value, list):
        return []
    actions: list[dict[str, str | None]] = []
    for item in value:
        if isinstance(item, str):
            action = item.strip()
            owner = None
            due_date = None
        elif isinstance(item, dict):
            action = as_text(item.get("action") or item.get("task"), "")
            owner = item.get("owner") if isinstance(item.get("owner"), str) else None
            due_date = item.get("due_date") if isinstance(item.get("due_date"), str) else None
        else:
            continue
        if action:
            actions.append({"owner": owner, "action": action, "due_date": due_date})
    return actions


def normalize_speaker_notes(value: Any, speakers: list[str]) -> list[dict[str, str]]:
    if isinstance(value, str):
        value = [{"speaker": speaker, "note": value} for speaker in speakers]
    elif isinstance(value, dict):
        value = [value]
    if not isinstance(value, list):
        value = []

    notes: list[dict[str, str]] = []
    for index, item in enumerate(value):
        if isinstance(item, str):
            speaker = speakers[index] if index < len(speakers) else f"Speaker {index + 1}"
            note = item.strip()
        elif isinstance(item, dict):
            speaker = as_text(item.get("speaker"), speakers[index] if index < len(speakers) else f"Speaker {index + 1}")
            note = as_text(item.get("note") or item.get("summary"), "")
        else:
            continue
        if note:
            notes.append({"speaker": speaker, "note": note})
    return notes
