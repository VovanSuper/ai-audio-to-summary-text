import json
import logging
import os
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Protocol

_PACKAGES_DIR = Path(__file__).resolve().parents[3] / "packages"
if str(_PACKAGES_DIR) not in sys.path:
    sys.path.insert(0, str(_PACKAGES_DIR))
from db.schema import SCHEMA_SQL  # noqa: E402  (path-injected import)


logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"), format="%(message)s")
ACTIVE_JOB_STATUSES = ["validating", "normalizing", "transcribing", "diarizing", "aligning", "summarizing"]
REJECTION_ERRORS = {"UNSUPPORTED_MEDIA_TYPE", "NOT_AUDIO", "AUDIO_DURATION_TOO_LONG"}
STAGE_TO_ERROR_CODE: dict[str, str] = {
    "validating": "AUDIO_DECODE_FAILED",
    "normalizing": "AUDIO_DECODE_FAILED",
    "transcribing": "ASR_FAILED",
    "diarizing": "DIARIZATION_FAILED",
    "aligning": "ALIGNMENT_FAILED",
    "summarizing": "SUMMARY_FAILED",
}
INTERNAL_ERROR = "INTERNAL_ERROR"


class PoolLike(Protocol):
    def acquire(self) -> Any: ...


class JobQueueLike(Protocol):
    async def enqueue(self, job_id: str) -> None: ...


def log(event: str, **data: object) -> None:
    logging.getLogger("worker-py").info(json.dumps({"ts": datetime.now(UTC).isoformat(), "service": "worker-py", "event": event, **data}))


async def claim_queued_job(pool: PoolLike, job_id: uuid.UUID, worker_id: str) -> Any | None:
    async with pool.acquire() as connection:
        return await connection.fetchrow(
            """
            update jobs
            set status = 'validating',
                status_message = 'Worker claimed job',
                progress_percent = coalesce(progress_percent, 5),
                worker_id = $2,
                heartbeat_at = now(),
                attempt_count = attempt_count + 1,
                updated_at = now()
            where id = $1 and status = 'queued'
            returning *
            """,
            job_id,
            worker_id,
        )


async def requeue_stale_jobs(pool: PoolLike, queue: JobQueueLike, stale_after_seconds: int) -> list[uuid.UUID]:
    stale_interval = f"{stale_after_seconds} seconds"
    async with pool.acquire() as connection:
        rows = await connection.fetch(
            """
            update jobs
            set status = 'queued',
                status_message = 'Requeued after stale worker heartbeat',
                progress_percent = 5,
                worker_id = null,
                last_requeued_at = now(),
                updated_at = now()
            where status in ('validating', 'normalizing', 'transcribing', 'diarizing', 'aligning', 'summarizing')
              and heartbeat_at is not null
              and heartbeat_at < now() - ($1::text)::interval
            returning id
            """,
            stale_interval,
        )
    job_ids = [row["id"] for row in rows]
    for job_id in job_ids:
        await queue.enqueue(str(job_id))
    if job_ids:
        log("jobs.requeued_stale", count=len(job_ids), job_ids=[str(job_id) for job_id in job_ids])
    return job_ids


async def set_status(
    connection: Any,
    job_id: uuid.UUID,
    status: str,
    message: str | None = None,
    progress_percent: int | None = None,
) -> None:
    log("job.status", job_id=str(job_id), status=status, message=message, progress_percent=progress_percent)
    result = await connection.execute(
        """
        update jobs
        set status = $2,
            status_message = $3,
            progress_percent = coalesce($4, progress_percent),
            heartbeat_at = now(),
            updated_at = now()
        where id = $1 and status <> 'cancelled'
        """,
        job_id,
        status,
        message,
        progress_percent,
    )
    if result == "UPDATE 0":
        raise RuntimeError("JOB_CANCELLED")


async def update_media_info(connection: Any, job_id: uuid.UUID, metadata: dict[str, object]) -> None:
    result = await connection.execute(
        """
        update jobs
        set content_type_detected = $2,
            duration_seconds = $3,
            detected_format = $4,
            audio_codec = $5,
            metadata_json = metadata_json || $6::jsonb,
            heartbeat_at = now(),
            updated_at = now()
        where id = $1 and status <> 'cancelled'
        """,
        job_id,
        metadata["content_type_detected"],
        metadata["audio_duration_seconds"],
        metadata["detected_format"],
        metadata["audio_codec"],
        json.dumps(metadata, ensure_ascii=False),
    )
    if result == "UPDATE 0":
        raise RuntimeError("JOB_CANCELLED")


async def mark_rejected(connection: Any, job_id: uuid.UUID, code: str) -> None:
    messages = {
        "UNSUPPORTED_MEDIA_TYPE": "Unsupported or invalid audio container.",
        "NOT_AUDIO": "File does not contain a valid audio stream.",
        "AUDIO_DURATION_TOO_LONG": "Audio duration exceeds the 2 hour limit.",
    }
    result = await connection.execute(
        """
        update jobs
        set status = 'rejected',
            status_message = $3,
            progress_percent = 100,
            error_code = $2,
            error_message = $3,
            heartbeat_at = null,
            worker_id = null,
            updated_at = now()
        where id = $1 and status <> 'cancelled'
        """,
        job_id,
        code,
        messages.get(code, "Audio file was rejected."),
    )
    if result == "UPDATE 0":
        log("job.rejection_skipped_cancelled", job_id=str(job_id), code=code)
        return
    log("job.rejected", job_id=str(job_id), code=code)


async def mark_failed(connection: Any, job_id: uuid.UUID, message: str, code: str = INTERNAL_ERROR) -> None:
    error_message = message.strip() or "Unexpected worker error"
    result = await connection.execute(
        """
        update jobs
        set status = 'failed',
            status_message = $2,
            progress_percent = 100,
            error_code = $3,
            error_message = $2,
            heartbeat_at = null,
            worker_id = null,
            updated_at = now()
        where id = $1 and status <> 'cancelled'
        """,
        job_id,
        error_message[:1000],
        code,
    )
    if result == "UPDATE 0":
        log("job.failure_skipped_cancelled", job_id=str(job_id), code=code, message=error_message[:1000])
        return
    log("job.failed", job_id=str(job_id), code=code, message=error_message[:1000])


async def mark_completed(
    connection: Any,
    job_id: uuid.UUID,
    metadata: dict[str, object],
    transcript: list[dict[str, Any]],
    summary: dict[str, Any],
) -> bool:
    result = await connection.execute(
        """
        update jobs
        set status = 'completed',
            status_message = 'Processing completed',
            progress_percent = 100,
            content_type_detected = $2,
            duration_seconds = $3,
            detected_format = $4,
            audio_codec = $5,
            transcript_json = $6::jsonb,
            summary_json = $7::jsonb,
            metadata_json = $8::jsonb,
            heartbeat_at = null,
            worker_id = null,
            updated_at = now(),
            completed_at = now()
        where id = $1 and status <> 'cancelled'
        """,
        job_id,
        metadata["content_type_detected"],
        metadata["audio_duration_seconds"],
        metadata["detected_format"],
        metadata["audio_codec"],
        json.dumps(transcript, ensure_ascii=False),
        json.dumps(summary, ensure_ascii=False),
        json.dumps(metadata, ensure_ascii=False),
    )
    return result != "UPDATE 0"


async def cleanup_old_jobs(pool: PoolLike, retention_seconds: int) -> list[dict[str, Any]]:
    """Delete completed/rejected/failed jobs older than `retention_seconds` and return the storage keys to remove.

    Returns a list of {id, storage_keys: [...]} so the caller can clean the storage volume.
    """
    interval = f"{retention_seconds} seconds"
    async with pool.acquire() as connection:
        rows = await connection.fetch(
            """
            delete from jobs
            where status in ('completed', 'rejected', 'failed')
              and updated_at < now() - ($1::text)::interval
            returning id, storage_key, metadata_json
            """,
            interval,
        )
    return [
        {
            "id": str(row["id"]),
            "storage_key": row["storage_key"],
            "metadata_json": parse_json_field(row["metadata_json"]),
        }
        for row in rows
    ]


def parse_json_field(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, str):
        return json.loads(value)
    return value
