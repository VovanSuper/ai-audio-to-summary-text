import json
import os
from datetime import UTC, datetime
from typing import Any, Callable


def _enabled(value: str | None) -> bool:
    return (value or "").lower() in {"1", "true", "yes", "on"}


def configured_hf_models() -> list[str]:
    models: list[str] = []
    if os.getenv("ASR_PROVIDER", "mock").lower() in {"faster-whisper", "faster_whisper"}:
        models.append(os.getenv("ASR_MODEL", "Systran/faster-whisper-small"))
    if os.getenv("DIARIZATION_PROVIDER", "mock").lower() == "pyannote":
        models.append(os.getenv("DIARIZATION_MODEL", "pyannote/speaker-diarization-community-1"))
    return list(dict.fromkeys(model for model in models if "/" in model))


def ensure_hf_models_cached(snapshot_download_fn: Callable[..., str] | None = None) -> dict[str, str]:
    if snapshot_download_fn is None:
        from huggingface_hub import snapshot_download

        snapshot_download_fn = snapshot_download

    token = os.getenv("HF_TOKEN") or None
    local_files_only = _enabled(os.getenv("HF_LOCAL_FILES_ONLY"))
    max_workers = int(os.getenv("HF_DOWNLOAD_WORKERS", "4"))
    cached: dict[str, str] = {}
    for model in configured_hf_models():
        cached[model] = snapshot_download_fn(
            repo_id=model,
            token=token,
            local_files_only=local_files_only,
            max_workers=max_workers,
        )
    return cached


def main() -> None:
    print(
        json.dumps(
            {
                "ts": datetime.now(UTC).isoformat(),
                "service": "worker-py",
                "event": "model_cache.started",
                "models": configured_hf_models(),
            }
        ),
        flush=True,
    )
    cached = ensure_hf_models_cached()
    print(
        json.dumps(
            {
                "ts": datetime.now(UTC).isoformat(),
                "service": "worker-py",
                "event": "model_cache.completed",
                "models": cached,
            }
        ),
        flush=True,
    )


if __name__ == "__main__":
    main()
