import asyncio
import os
from pathlib import Path
from typing import Any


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
