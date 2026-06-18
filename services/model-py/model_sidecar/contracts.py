from __future__ import annotations

from typing import Any, Literal, TypedDict


class ModelTask(TypedDict):
    type: Literal["model.asr_diarize"]
    normalized_storage_key: str
    asr_model: str
    diarization_model: str


def validate_model_task(payload: dict[str, Any]) -> ModelTask:
    if payload.get("type") != "model.asr_diarize":
        raise ValueError("type must be model.asr_diarize")
    normalized_storage_key = payload.get("normalized_storage_key")
    if not isinstance(normalized_storage_key, str) or not normalized_storage_key:
        raise ValueError("normalized_storage_key is required")
    return {
        "type": "model.asr_diarize",
        "normalized_storage_key": normalized_storage_key,
        "asr_model": str(payload.get("asr_model") or "mock-asr"),
        "diarization_model": str(payload.get("diarization_model") or "mock-diarization"),
    }


def build_mock_result(job_id: str, task: ModelTask) -> dict[str, Any]:
    return {
        "type": "model.result",
        "status": "ok",
        "asr_json": {
            "job_id": job_id,
            "model": task["asr_model"],
            "words": [
                {"speaker": "Speaker 1", "text": "hello", "start": 0.0, "end": 1.0},
            ],
        },
        "diarization_json": {
            "job_id": job_id,
            "model": task["diarization_model"],
            "turns": [
                {"speaker": "Speaker 1", "start": 0.0, "end": 1.0},
            ],
        },
        "warnings": [],
    }


def build_retryable_error(code: str, message: str, *, resume_stage: str) -> dict[str, Any]:
    return {
        "type": "model.result",
        "status": "retryable_error",
        "error": {
            "code": code,
            "message": message,
            "transient": True,
            "resume_stage": resume_stage,
        },
        "warnings": [],
    }
