import os
from pathlib import Path
from typing import Any

import httpx

import worker.summary as _summary
import worker.transcription as _transcription
from worker.alignment import assign_speakers_to_words, group_words_by_speaker
from worker.diarization import diarize_audio, extract_diarization_turns, resolve_diarization_kwargs
from worker.media import detect_audio_signature, ffprobe, normalize_audio, validate_probe
from worker.progress import ORDERED_PIPELINE_STAGES, run_with_stage_heartbeat
from worker.summary import mock_summary, normalize_summary, ollama_summary, parse_json_object
from worker.transcription import format_asr_progress, mock_transcribe, resolve_asr_runtime_options


STORAGE_ROOT = Path(os.getenv("STORAGE_ROOT", "/data"))
faster_whisper_transcribe = _transcription.faster_whisper_transcribe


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


async def openai_compatible_summary(transcript: list[dict[str, Any]]) -> dict[str, Any]:
    _summary.httpx = httpx
    return await _summary.openai_compatible_summary(transcript)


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
