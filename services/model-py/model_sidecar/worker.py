from __future__ import annotations

import json
import time
import uuid
from datetime import datetime, timezone
from typing import Any

from .contracts import build_retryable_error, validate_model_task
from .inference import run_model_task


AUDIO_MODEL_TASKS = "audio.model.tasks"
AUDIO_MODEL_RESULTS = "audio.model.results"
MODEL_GROUP = "model-workers"


def ensure_model_group(redis: Any) -> None:
    try:
        redis.xgroup_create(AUDIO_MODEL_TASKS, MODEL_GROUP, id="$", mkstream=True)
    except Exception as exc:
        if "BUSYGROUP" not in str(exc):
            raise


def read_and_handle_once(redis: Any, *, consumer: str, block_ms: int = 5000) -> bool:
    read = redis.xreadgroup(
        groupname=MODEL_GROUP,
        consumername=consumer,
        streams={AUDIO_MODEL_TASKS: ">"},
        count=1,
        block=block_ms,
    )
    item = _first_message(read)
    if item is None:
        return False
    stream, message_id, fields = item
    envelope = json.loads(fields["payload"])
    result = _handle_envelope(envelope)
    redis.xadd(AUDIO_MODEL_RESULTS, _stream_fields(result))
    redis.xack(stream, MODEL_GROUP, message_id)
    return True


def serve_forever(redis: Any, *, consumer: str) -> None:
    ensure_model_group(redis)
    while True:
        read_and_handle_once(redis, consumer=consumer)


def _handle_envelope(envelope: dict[str, Any]) -> dict[str, Any]:
    try:
        task = validate_model_task(envelope.get("payload", {}))
        payload = run_model_task(task)
    except Exception as exc:
        payload = build_retryable_error("MODEL_TASK_INVALID", str(exc), resume_stage="transcribing")
    return {
        "schema_version": 1,
        "message_id": str(uuid.uuid4()),
        "correlation_id": envelope.get("correlation_id") or str(uuid.uuid4()),
        "job_id": envelope.get("job_id"),
        "stage": "diarizing",
        "attempt": envelope.get("attempt", 1),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "idempotency_key": f"{envelope.get('job_id')}:model-result:{envelope.get('attempt', 1)}",
        "payload": payload,
    }


def _stream_fields(envelope: dict[str, Any]) -> dict[str, str]:
    return {
        "message_id": str(envelope["message_id"]),
        "job_id": str(envelope["job_id"]),
        "stage": str(envelope["stage"]),
        "payload": json.dumps(envelope),
    }


def _first_message(read: Any) -> tuple[str, str, dict[str, str]] | None:
    if not read:
        return None
    stream, messages = read[0]
    if not messages:
        return None
    message_id, fields = messages[0]
    return str(stream), str(message_id), fields
