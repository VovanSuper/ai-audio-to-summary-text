from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import Any, Callable

from .contracts import build_mock_result, build_retryable_error


Transcriber = Callable[[Path, dict[str, Any]], list[dict[str, Any]]]
Diarizer = Callable[[Path, dict[str, Any]], list[dict[str, Any]]]

_whisper_model_cache: dict[tuple[str, str, str, int], Any] = {}
_whisper_model_lock = threading.Lock()


def run_model_task(
    task: dict[str, Any],
    *,
    storage_root: str | Path | None = None,
    transcribe: Transcriber | None = None,
    diarize: Diarizer | None = None,
) -> dict[str, Any]:
    try:
        root = Path(storage_root or os.getenv("STORAGE_ROOT", "/data"))
        audio_path = resolve_storage_path(root, str(task["normalized_storage_key"]))
        segments = (transcribe or transcribe_audio)(audio_path, task)
        turns = (diarize or diarize_audio)(audio_path, task)
        words = assign_speakers_to_words(flatten_words(segments), turns)
        return {
            "type": "model.result",
            "status": "ok",
            "asr_json": {
                "provider": normalized_provider(os.getenv("ASR_PROVIDER", "mock")),
                "model": str(task.get("asr_model") or os.getenv("ASR_MODEL") or "mock-asr"),
                "normalized_storage_key": str(task["normalized_storage_key"]),
                "segments": segments,
                "words": words,
            },
            "diarization_json": {
                "provider": normalized_provider(os.getenv("DIARIZATION_PROVIDER", "mock")),
                "model": str(task.get("diarization_model") or os.getenv("DIARIZATION_MODEL") or "mock-diarization"),
                "turns": turns,
            },
            "warnings": [],
        }
    except ValueError:
        raise
    except Exception as exc:
        return build_retryable_error("MODEL_PROVIDER_FAILED", str(exc), resume_stage="transcribing")


def resolve_storage_path(storage_root: Path, storage_key: str) -> Path:
    root = storage_root.resolve()
    path = (root / storage_key).resolve()
    try:
        path.relative_to(root)
    except ValueError as exc:
        raise ValueError("normalized_storage_key resolves outside storage root") from exc
    return path


def transcribe_audio(path: Path, task: dict[str, Any]) -> list[dict[str, Any]]:
    provider = normalized_provider(os.getenv("ASR_PROVIDER", "mock"))
    if provider in {"mock", "fixture"}:
        return mock_segments(task)
    if provider == "faster-whisper":
        return faster_whisper_transcribe(path, task)
    raise RuntimeError(f"Unsupported ASR_PROVIDER: {provider}")


def mock_segments(task: dict[str, Any]) -> list[dict[str, Any]]:
    result = build_mock_result("job", {
        "type": "model.asr_diarize",
        "normalized_storage_key": str(task["normalized_storage_key"]),
        "asr_model": str(task.get("asr_model") or "mock-asr"),
        "diarization_model": str(task.get("diarization_model") or "mock-diarization"),
    })
    return [{
        "start": 0.0,
        "end": 1.0,
        "text": "hello",
        "words": [
            {
                "start": word["start"],
                "end": word["end"],
                "word": word["text"],
                "speaker": word.get("speaker", "Speaker 1"),
            }
            for word in result["asr_json"]["words"]
        ],
    }]


def faster_whisper_transcribe(path: Path, task: dict[str, Any]) -> list[dict[str, Any]]:
    model_name = str(task.get("asr_model") or os.getenv("ASR_MODEL") or "deepdml/faster-whisper-large-v3-turbo-ct2")
    runtime_options = resolve_asr_runtime_options()
    beam_size = int(os.getenv("ASR_BEAM_SIZE", "5"))
    vad_filter = os.getenv("ASR_VAD_FILTER", "true").lower() in {"1", "true", "yes", "on"}
    language = os.getenv("ASR_LANGUAGE") or None

    model = get_faster_whisper_model(model_name, runtime_options)
    segments, _ = model.transcribe(
        str(path),
        beam_size=beam_size,
        vad_filter=vad_filter,
        word_timestamps=True,
        language=language,
    )
    output: list[dict[str, Any]] = []
    for segment in segments:
        words = []
        for word in getattr(segment, "words", None) or []:
            words.append({
                "start": float(word.start if word.start is not None else segment.start),
                "end": float(word.end if word.end is not None else segment.end),
                "word": str(word.word).strip(),
                "speaker": "UNKNOWN_SPEAKER",
            })
        if not words and str(segment.text).strip():
            words.append({
                "start": float(segment.start),
                "end": float(segment.end),
                "word": str(segment.text).strip(),
                "speaker": "UNKNOWN_SPEAKER",
            })
        output.append({
            "start": float(segment.start),
            "end": float(segment.end),
            "text": str(segment.text).strip(),
            "words": words,
        })
    return output


def get_faster_whisper_model(model_name: str, runtime_options: dict[str, Any]) -> Any:
    from faster_whisper import WhisperModel

    key = (
        model_name,
        str(runtime_options.get("device", "auto")),
        str(runtime_options.get("compute_type", "default")),
        int(runtime_options.get("cpu_threads", 0) or 0),
    )
    with _whisper_model_lock:
        if key not in _whisper_model_cache:
            _whisper_model_cache[key] = WhisperModel(model_name, **runtime_options)
        return _whisper_model_cache[key]


def resolve_asr_runtime_options() -> dict[str, Any]:
    device = os.getenv("ASR_DEVICE", "auto") or "auto"
    if device == "auto":
        device = "cuda" if torch_cuda_available() else "cpu"
    compute_type = os.getenv("ASR_COMPUTE_TYPE", "auto") or "auto"
    if compute_type in {"", "auto", "default"}:
        compute_type = "int8_float16" if device == "cuda" else "int8"
    cpu_threads = int(os.getenv("ASR_CPU_THREADS") or max(1, min(os.cpu_count() or 1, 8)))
    return {
        "device": device,
        "compute_type": compute_type,
        "cpu_threads": cpu_threads,
        "local_files_only": os.getenv("ASR_LOCAL_FILES_ONLY", "true").lower() in {"1", "true", "yes", "on"},
    }


def torch_cuda_available() -> bool:
    try:
        import torch

        return bool(torch.cuda.is_available())
    except Exception:
        return False


def diarize_audio(path: Path, task: dict[str, Any]) -> list[dict[str, Any]]:
    provider = normalized_provider(os.getenv("DIARIZATION_PROVIDER", "mock"))
    if provider in {"mock", "none", "disabled"}:
        return []
    if provider == "pyannote":
        return pyannote_diarize(path, task)
    raise RuntimeError(f"Unsupported DIARIZATION_PROVIDER: {provider}")


def pyannote_diarize(path: Path, task: dict[str, Any]) -> list[dict[str, Any]]:
    from pyannote.audio import Pipeline
    import torch

    token = os.getenv("HF_TOKEN")
    if not token:
        raise RuntimeError("HF_TOKEN is required when DIARIZATION_PROVIDER=pyannote")
    model_name = str(task.get("diarization_model") or os.getenv("DIARIZATION_MODEL") or "pyannote/speaker-diarization-community-1")
    pipeline = Pipeline.from_pretrained(model_name, token=token)
    device = os.getenv("DIARIZATION_DEVICE", "auto")
    if device and device != "auto":
        pipeline.to(torch.device(device))
    diarization = pipeline(str(path), **resolve_diarization_kwargs())
    return extract_diarization_turns(diarization)


def resolve_diarization_kwargs() -> dict[str, int]:
    speaker_count = os.getenv("DIARIZATION_SPEAKER_COUNT")
    if speaker_count:
        return {"num_speakers": int(speaker_count)}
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


def flatten_words(segments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    words: list[dict[str, Any]] = []
    for segment in segments:
        for word in segment.get("words", []):
            words.append({
                "start": float(word.get("start", segment.get("start", 0.0))),
                "end": float(word.get("end", segment.get("end", 0.0))),
                "text": str(word.get("text") or word.get("word") or "").strip(),
                "speaker": str(word.get("speaker") or "UNKNOWN_SPEAKER"),
            })
    return words


def assign_speakers_to_words(words: list[dict[str, Any]], turns: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not turns:
        return words
    assigned = []
    for word in words:
        midpoint = (float(word["start"]) + float(word["end"])) / 2
        matching = next((turn for turn in turns if float(turn["start"]) <= midpoint <= float(turn["end"])), None)
        assigned.append({
            **word,
            "speaker": str(matching["speaker"]) if matching else word["speaker"],
        })
    return assigned


def normalized_provider(provider: str) -> str:
    return provider.lower().replace("_", "-")
