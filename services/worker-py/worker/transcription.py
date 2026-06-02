import asyncio
import os
import threading
import time
from pathlib import Path
from typing import Any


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


_faster_whisper_model_cache: dict[tuple[str, str, int, int, str], Any] = {}
_faster_whisper_model_lock = threading.Lock()


def _faster_whisper_cache_key(model_name: str, runtime_options: dict[str, Any]) -> tuple[str, str, str, int, str]:
    return (
        model_name,
        str(runtime_options.get("device", "auto")),
        str(runtime_options.get("compute_type", "default")),
        int(runtime_options.get("cpu_threads", 0) or 0),
        str(runtime_options.get("download_root", "")),
    )


def _get_faster_whisper_model(model_name: str, runtime_options: dict[str, Any]) -> Any:
    from faster_whisper import WhisperModel

    key = _faster_whisper_cache_key(model_name, runtime_options)
    with _faster_whisper_model_lock:
        if key in _faster_whisper_model_cache:
            return _faster_whisper_model_cache[key]
        model = WhisperModel(model_name, **runtime_options)
        _faster_whisper_model_cache[key] = model
        return model


def _reset_faster_whisper_cache() -> None:
    with _faster_whisper_model_lock:
        _faster_whisper_model_cache.clear()


async def faster_whisper_transcribe(path: Path, on_progress: Any = None) -> list[dict[str, Any]]:
    model_name = os.getenv("ASR_MODEL", "deepdml/faster-whisper-large-v3-turbo-ct2")

    runtime_options = resolve_asr_runtime_options()
    beam_size = int(os.getenv("ASR_BEAM_SIZE", "5"))
    vad_filter = os.getenv("ASR_VAD_FILTER", "true").lower() in {"1", "true", "yes", "on"}
    language = os.getenv("ASR_LANGUAGE") or None
    loop = asyncio.get_running_loop()
    progress_queue: asyncio.Queue[float | None] = asyncio.Queue()

    def run() -> list[dict[str, Any]]:
        model = _get_faster_whisper_model(model_name, runtime_options)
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
