import asyncio
import json
import os
import time
from pathlib import Path
from typing import Any

import httpx


MAX_AUDIO_SECONDS = float(os.getenv("MAX_AUDIO_SECONDS", "7200"))
STORAGE_ROOT = Path(os.getenv("STORAGE_ROOT", "/data"))
ORDERED_PIPELINE_STAGES = ["validating", "normalizing", "transcribing", "diarizing", "aligning", "summarizing"]
SUMMARY_JSON_REPAIRED_WARNING = "Summary JSON response was truncated and repaired."
SUMMARY_JSON_UNESCAPED_QUOTES_REPAIRED_WARNING = "Summary JSON response contained unescaped quotes and was repaired."


def detect_audio_signature(header: bytes) -> str | None:
    if header.startswith(b"ID3") or header[:2] in {b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"}:
        return "mp3"
    if header.startswith(b"RIFF") and header[8:12] == b"WAVE":
        return "wav"
    if header.startswith(b"fLaC"):
        return "flac"
    if header.startswith(b"OggS"):
        return "ogg"
    if header.startswith(b"\x1a\x45\xdf\xa3"):
        return "webm"
    if len(header) >= 12 and header[4:8] == b"ftyp" and header[8:12] in {b"M4A ", b"isom", b"mp42", b"mp41"}:
        return "m4a"
    return None


async def run_json_command(args: list[str], timeout: float = 120) -> dict[str, Any]:
    process = await asyncio.create_subprocess_exec(
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=timeout)
    if process.returncode != 0:
        raise RuntimeError(stderr.decode("utf-8", errors="replace"))
    return json.loads(stdout.decode("utf-8"))


async def ffprobe(path: Path) -> dict[str, Any]:
    return await run_json_command(
        [
            "ffprobe",
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(path),
        ]
    )


async def normalize_audio(input_path: Path, output_path: Path, duration_seconds: float) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    timeout = min(1800, max(120, duration_seconds * 2))
    process = await asyncio.create_subprocess_exec(
        "ffmpeg",
        "-hide_banner",
        "-nostdin",
        "-y",
        "-i",
        str(input_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "wav",
        str(output_path),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await asyncio.wait_for(process.communicate(), timeout=timeout)
    if process.returncode != 0:
        raise RuntimeError(stderr.decode("utf-8", errors="replace"))


def validate_probe(probe: dict[str, Any]) -> tuple[float, str, str]:
    audio_streams = [stream for stream in probe.get("streams", []) if stream.get("codec_type") == "audio"]
    if not audio_streams:
        raise ValueError("NOT_AUDIO")
    duration = float(probe.get("format", {}).get("duration") or audio_streams[0].get("duration") or 0)
    if duration <= 0:
        raise ValueError("NOT_AUDIO")
    if duration > MAX_AUDIO_SECONDS:
        raise ValueError("AUDIO_DURATION_TOO_LONG")
    return duration, probe.get("format", {}).get("format_name", "unknown"), audio_streams[0].get("codec_name", "unknown")


async def mock_transcribe(_: Path) -> list[dict[str, Any]]:
    return [
        {
            "start": 0.0,
            "end": 5.0,
            "text": "Это тестовая расшифровка русского аудио.",
            "words": [
                {"start": 0.0, "end": 0.8, "word": "Это", "speaker": "SPEAKER_00"},
                {"start": 0.8, "end": 1.8, "word": "тестовая", "speaker": "SPEAKER_00"},
                {"start": 1.8, "end": 3.0, "word": "расшифровка", "speaker": "SPEAKER_00"},
                {"start": 3.0, "end": 4.0, "word": "русского", "speaker": "SPEAKER_01"},
                {"start": 4.0, "end": 5.0, "word": "аудио", "speaker": "SPEAKER_01"},
            ],
        }
    ]


def _torch_cuda_available() -> bool:
    try:
        import torch

        return bool(torch.cuda.is_available())
    except Exception:
        return False


def resolve_asr_runtime_options(
    cuda_available: Any = _torch_cuda_available,
    cpu_count: Any = os.cpu_count,
) -> dict[str, Any]:
    requested_device = (os.getenv("ASR_DEVICE", "auto") or "auto").lower()
    requested_compute_type = (os.getenv("ASR_COMPUTE_TYPE", "auto") or "auto").lower()

    if requested_device == "auto":
        device = "cuda" if cuda_available() else "cpu"
    else:
        device = requested_device

    if requested_compute_type in {"", "auto", "default"}:
        compute_type = "int8_float16" if device == "cuda" else "int8"
    else:
        compute_type = requested_compute_type

    configured_threads = os.getenv("ASR_CPU_THREADS")
    if configured_threads:
        cpu_threads = max(1, int(configured_threads))
    else:
        cpu_threads = max(1, min(int(cpu_count() or 1), 8))

    local_files_only = os.getenv("ASR_LOCAL_FILES_ONLY", "true").lower() in {"1", "true", "yes", "on"}

    return {
        "device": device,
        "compute_type": compute_type,
        "cpu_threads": cpu_threads,
        "local_files_only": local_files_only,
    }


def format_asr_progress(
    completed_seconds: float,
    duration_seconds: float,
    elapsed_seconds: float | None = None,
) -> tuple[str, int]:
    bounded_completed = min(max(completed_seconds, 0.0), duration_seconds)
    percent = min(59, max(45, int(45 + (bounded_completed / duration_seconds) * 14))) if duration_seconds > 0 else 45
    if elapsed_seconds is None:
        return f"Transcribing audio ({bounded_completed / 60:.1f} / {duration_seconds / 60:.1f} min)", percent
    return (
        f"Transcribing audio ({elapsed_seconds / 60:.1f} min elapsed, "
        f"{bounded_completed / 60:.1f} / {duration_seconds / 60:.1f} min recognized)",
        percent,
    )


async def faster_whisper_transcribe(path: Path, on_progress: Any = None) -> list[dict[str, Any]]:
    from faster_whisper import WhisperModel

    model_name = os.getenv("ASR_MODEL", "deepdml/faster-whisper-large-v3-turbo-ct2")

    runtime_options = resolve_asr_runtime_options()
    beam_size = int(os.getenv("ASR_BEAM_SIZE", "5"))
    vad_filter = os.getenv("ASR_VAD_FILTER", "true").lower() in {"1", "true", "yes", "on"}
    language = os.getenv("ASR_LANGUAGE") or None
    loop = asyncio.get_running_loop()
    progress_queue: asyncio.Queue[float | None] = asyncio.Queue()

    def run() -> list[dict[str, Any]]:
        model = WhisperModel(model_name, **runtime_options)
        segments, _ = model.transcribe(
            str(path),
            beam_size=beam_size,
            vad_filter=vad_filter,
            word_timestamps=True,
            language=language,
        )
        result: list[dict[str, Any]] = []
        for segment in segments:
            words = []
            for word in segment.words or []:
                words.append(
                    {
                        "start": float(word.start if word.start is not None else segment.start),
                        "end": float(word.end if word.end is not None else segment.end),
                        "word": word.word.strip(),
                        "speaker": "UNKNOWN_SPEAKER",
                    }
                )
            if not words and segment.text.strip():
                words.append(
                    {
                        "start": float(segment.start),
                        "end": float(segment.end),
                        "word": segment.text.strip(),
                        "speaker": "UNKNOWN_SPEAKER",
                }
            )
            if on_progress:
                loop.call_soon_threadsafe(progress_queue.put_nowait, float(segment.end))
            result.append(
                {
                    "start": float(segment.start),
                    "end": float(segment.end),
                    "text": segment.text.strip(),
                    "words": words,
                }
            )
        return result

    thread_task = asyncio.create_task(asyncio.to_thread(run))
    last_progress_second = 0.0
    last_report_time = 0.0
    while not thread_task.done():
        try:
            progress_second = await asyncio.wait_for(progress_queue.get(), timeout=1)
        except asyncio.TimeoutError:
            continue
        if progress_second is None:
            continue
        now = time.monotonic()
        if progress_second > last_progress_second and now - last_report_time >= 5:
            last_progress_second = progress_second
            last_report_time = now
            await on_progress(progress_second)
    return await thread_task


async def transcribe_audio(path: Path, on_progress: Any = None) -> list[dict[str, Any]]:
    provider = os.getenv("ASR_PROVIDER", "mock").lower()
    if provider in {"mock", "fixture"}:
        segments = await mock_transcribe(path)
        if on_progress and segments:
            await on_progress(float(segments[-1]["end"]))
        return segments
    if provider in {"faster-whisper", "faster_whisper"}:
        return await faster_whisper_transcribe(path, on_progress)
    raise RuntimeError(f"Unsupported ASR_PROVIDER: {provider}")


async def pyannote_diarize(path: Path) -> list[dict[str, Any]]:
    from pyannote.audio import Pipeline
    import torch

    token = os.getenv("HF_TOKEN")
    if not token:
        raise RuntimeError("HF_TOKEN is required when DIARIZATION_PROVIDER=pyannote")

    model_name = os.getenv("DIARIZATION_MODEL", "pyannote/speaker-diarization-community-1")
    device = os.getenv("DIARIZATION_DEVICE", "auto")

    def run() -> list[dict[str, Any]]:
        pipeline = Pipeline.from_pretrained(model_name, token=token)
        if device and device != "auto":
            pipeline.to(torch.device(device))
        diarization = pipeline(str(path), **resolve_diarization_kwargs())
        return extract_diarization_turns(diarization)

    return await asyncio.to_thread(run)


def resolve_diarization_kwargs() -> dict[str, int]:
    speaker_count_hint = os.getenv("DIARIZATION_SPEAKER_COUNT")
    if speaker_count_hint:
        return {"num_speakers": int(speaker_count_hint)}

    kwargs: dict[str, int] = {}
    min_speakers = os.getenv("DIARIZATION_MIN_SPEAKERS")
    max_speakers = os.getenv("DIARIZATION_MAX_SPEAKERS")
    if min_speakers:
        kwargs["min_speakers"] = int(min_speakers)
    if max_speakers:
        kwargs["max_speakers"] = int(max_speakers)
    return kwargs


def extract_diarization_turns(diarization: Any) -> list[dict[str, Any]]:
    annotation = getattr(diarization, "exclusive_speaker_diarization", None)
    if annotation is None:
        annotation = getattr(diarization, "speaker_diarization", None)
    if annotation is None:
        annotation = diarization
    if not hasattr(annotation, "itertracks"):
        raise RuntimeError(f"Unsupported pyannote diarization output: {type(diarization).__name__}")
    return [
        {"start": float(turn.start), "end": float(turn.end), "speaker": str(speaker)}
        for turn, _, speaker in annotation.itertracks(yield_label=True)
    ]


async def diarize_audio(path: Path) -> list[dict[str, Any]]:
    provider = os.getenv("DIARIZATION_PROVIDER", "mock").lower()
    if provider in {"mock", "none", "disabled"}:
        return []
    if provider == "pyannote":
        return await pyannote_diarize(path)
    raise RuntimeError(f"Unsupported DIARIZATION_PROVIDER: {provider}")


async def run_with_stage_heartbeat(task: Any, on_heartbeat: Any, interval_seconds: float = 30) -> Any:
    started = time.monotonic()
    pending = asyncio.create_task(task)
    try:
        while not pending.done():
            try:
                return await asyncio.wait_for(asyncio.shield(pending), timeout=interval_seconds)
            except asyncio.TimeoutError:
                await on_heartbeat(time.monotonic() - started)
        return await pending
    finally:
        if not pending.done():
            pending.cancel()


def _overlap_seconds(start_a: float, end_a: float, start_b: float, end_b: float) -> float:
    return max(0.0, min(end_a, end_b) - max(start_a, start_b))


def speaker_for_interval(start: float, end: float, turns: list[dict[str, Any]], tolerance_seconds: float = 0.3) -> str:
    best_turn = None
    best_overlap = 0.0
    for turn in turns:
        overlap = _overlap_seconds(start, end, float(turn["start"]), float(turn["end"]))
        if overlap > best_overlap:
            best_overlap = overlap
            best_turn = turn
    if best_turn and best_overlap > 0:
        return str(best_turn["speaker"])

    expanded_start = start - tolerance_seconds
    expanded_end = end + tolerance_seconds
    for turn in turns:
        if _overlap_seconds(expanded_start, expanded_end, float(turn["start"]), float(turn["end"])) > 0:
            return str(turn["speaker"])
    return "UNKNOWN_SPEAKER"


def assign_speakers_to_words(words: list[dict[str, Any]], turns: list[dict[str, Any]]) -> list[dict[str, Any]]:
    assigned: list[dict[str, Any]] = []
    tolerance_seconds = float(os.getenv("DIARIZATION_ALIGNMENT_TOLERANCE_SECONDS", "0.3"))
    for word in words:
        word_start = float(word["start"])
        word_end = float(word["end"])
        assigned.append(
            {
                **word,
                "speaker": speaker_for_interval(word_start, word_end, turns, tolerance_seconds),
            }
        )
    return assigned


def normalize_speaker(raw: str) -> str:
    if raw.startswith("SPEAKER_"):
        return f"Speaker {int(raw.split('_')[-1]) + 1}"
    return raw or "Unknown Speaker"


def group_words_by_speaker(words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    segments: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None
    for word in words:
        speaker = normalize_speaker(str(word.get("speaker") or "UNKNOWN_SPEAKER"))
        text = str(word.get("word") or "").strip()
        if not text:
            continue
        if current and current["speaker"] == speaker:
            current["end_seconds"] = float(word["end"])
            current["text"] = f"{current['text']} {text}"
        else:
            if current:
                segments.append(current)
            current = {
                "speaker": speaker,
                "start_seconds": float(word["start"]),
                "end_seconds": float(word["end"]),
                "text": text,
            }
    if current:
        segments.append(current)
    return segments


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
    if summary_provider in {"lmstudio", "lm-studio"}:
        base_url = first_env("LMSTUDIO_BASE_URL", "OPENAI_COMPAT_BASE_URL", "LLM_BASE_URL", default="http://host.docker.internal:1234").rstrip("/")
        model = first_env("LMSTUDIO_MODEL", "OPENAI_COMPAT_MODEL", "LLM_MODEL", default="google/gemma-4-e4b")
    else:
        base_url = first_env("OPENAI_COMPAT_BASE_URL", "LLM_BASE_URL", default="http://host.docker.internal:1234").rstrip("/")
        model = first_env("OPENAI_COMPAT_MODEL", "LLM_MODEL", default="local-model")
    timeout_seconds = float(os.getenv("SUMMARY_TIMEOUT_SECONDS", "600"))
    num_predict = int(os.getenv("SUMMARY_NUM_PREDICT", "2000"))
    temperature = float(os.getenv("SUMMARY_TEMPERATURE", "0.1"))
    response_format = first_env("OPENAI_COMPAT_RESPONSE_FORMAT", "SUMMARY_RESPONSE_FORMAT", default="")
    if summary_provider in {"lmstudio", "lm-studio"} and not response_format:
        response_format = "text"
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
                payload["response_format"] = {"type": response_format}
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


async def report_stage(on_stage: Any, stage: str, message: str, progress_percent: int | None = None) -> None:
    if on_stage:
        await on_stage(stage, message, progress_percent)


async def report_media_info(on_media_info: Any, metadata: dict[str, Any]) -> None:
    if on_media_info:
        await on_media_info(metadata)


async def process_audio(
    storage_key: str,
    on_stage: Any = None,
    on_media_info: Any = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
    input_path = STORAGE_ROOT / storage_key
    await report_stage(on_stage, "validating", "Inspecting uploaded media", 10)
    with input_path.open("rb") as source:
        signature = detect_audio_signature(source.read(64))
    if not signature:
        raise ValueError("UNSUPPORTED_MEDIA_TYPE")

    probe = await ffprobe(input_path)
    duration, detected_format, codec = validate_probe(probe)
    metadata = {
        "runtime": "python",
        "content_type_detected": signature,
        "detected_format": detected_format,
        "audio_codec": codec,
        "audio_duration_seconds": duration,
        "asr_provider": os.getenv("ASR_PROVIDER", "mock"),
        "diarization_provider": os.getenv("DIARIZATION_PROVIDER", "mock"),
        "summary_provider": os.getenv("SUMMARY_PROVIDER", "mock"),
    }
    await report_media_info(on_media_info, metadata)
    normalized_key = f"normalized/{input_path.stem}.wav"
    normalized_path = STORAGE_ROOT / normalized_key
    await report_stage(on_stage, "normalizing", "Converting audio to mono 16 kHz WAV", 25)
    await normalize_audio(input_path, normalized_path, duration)

    await report_stage(on_stage, "transcribing", "Running ASR provider", 45)

    last_asr_completed_seconds = 0.0

    async def report_asr_progress(completed_seconds: float) -> None:
        nonlocal last_asr_completed_seconds
        last_asr_completed_seconds = min(max(completed_seconds, 0.0), duration)
        message, percent = format_asr_progress(last_asr_completed_seconds, duration)
        await report_stage(
            on_stage,
            "transcribing",
            message,
            percent,
        )

    async def report_asr_heartbeat(elapsed_seconds: float) -> None:
        message, percent = format_asr_progress(last_asr_completed_seconds, duration, elapsed_seconds)
        await report_stage(on_stage, "transcribing", message, percent)

    asr_segments = await run_with_stage_heartbeat(
        transcribe_audio(normalized_path, report_asr_progress),
        report_asr_heartbeat,
        interval_seconds=float(os.getenv("ASR_PROGRESS_INTERVAL_SECONDS", "15")),
    )
    words = [word for segment in asr_segments for word in segment.get("words", [])]
    await report_stage(on_stage, "diarizing", "Assigning speaker turns", 60)

    async def report_diarization_progress(elapsed_seconds: float) -> None:
        estimated_seconds = max(duration * 0.25, 60)
        percent = min(69, max(60, int(60 + (elapsed_seconds / estimated_seconds) * 9)))
        await report_stage(
            on_stage,
            "diarizing",
            f"Assigning speaker turns ({elapsed_seconds / 60:.1f} min elapsed)",
            percent,
        )

    diarization_turns = await run_with_stage_heartbeat(
        diarize_audio(normalized_path),
        report_diarization_progress,
        interval_seconds=float(os.getenv("DIARIZATION_PROGRESS_INTERVAL_SECONDS", "30")),
    )
    diarization_provider = os.getenv("DIARIZATION_PROVIDER", "mock").lower()
    if diarization_provider not in {"mock", "none", "disabled"} and not diarization_turns:
        raise RuntimeError(f"Diarization provider {diarization_provider} produced no speaker turns.")
    metadata = {
        **metadata,
        "diarization_turn_count": len(diarization_turns),
        "diarization_speaker_count": len({turn["speaker"] for turn in diarization_turns}),
    }
    if diarization_turns:
        words = assign_speakers_to_words(words, diarization_turns)
    await report_stage(on_stage, "aligning", "Aligning transcript words to speakers", 70)
    transcript = group_words_by_speaker(words)

    await report_stage(on_stage, "summarizing", "Creating brief summary", 85)

    async def create_summary() -> dict[str, Any]:
        summary_provider = os.getenv("SUMMARY_PROVIDER", "mock").lower()
        if summary_provider == "ollama":
            return await ollama_summary(transcript)
        if summary_provider in {"openai", "openai-compatible", "openai_compatible", "lmstudio", "lm-studio"}:
            return await openai_compatible_summary(transcript)
        return mock_summary(transcript)

    async def report_summary_progress(elapsed_seconds: float) -> None:
        estimated_seconds = max(float(os.getenv("SUMMARY_PROGRESS_ESTIMATED_SECONDS", "180")), 30)
        percent = min(95, max(85, int(85 + (elapsed_seconds / estimated_seconds) * 10)))
        await report_stage(
            on_stage,
            "summarizing",
            f"Creating brief summary ({elapsed_seconds / 60:.1f} min elapsed)",
            percent,
        )

    summary = await run_with_stage_heartbeat(
        create_summary(),
        report_summary_progress,
        interval_seconds=float(os.getenv("SUMMARY_PROGRESS_INTERVAL_SECONDS", "15")),
    )

    metadata = {
        **metadata,
        "normalized_storage_key": normalized_key,
    }
    return metadata, transcript, summary
