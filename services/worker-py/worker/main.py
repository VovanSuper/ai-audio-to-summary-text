import asyncio
import json
import os
import uuid
from datetime import UTC, datetime

import asyncpg
import redis.asyncio as redis

from worker.model_cache import configured_hf_models, ensure_hf_models_cached
from worker.pipeline import process_audio


DATABASE_URL = os.getenv("DATABASE_URL", "postgres://audioscratch:audioscratch@localhost:5432/audioscratch")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
QUEUE_NAME = os.getenv("QUEUE_NAME", "audio-jobs")
_cached_model_key: tuple[str, ...] | None = None
_model_cache_lock = asyncio.Lock()
ACTIVE_JOB_STATUSES = ["validating", "normalizing", "transcribing", "diarizing", "aligning", "summarizing"]


SCHEMA_SQL = """
create table if not exists jobs (
  id uuid primary key,
  status text not null,
  status_message text,
  progress_percent integer,
  original_filename text not null,
  content_type_reported text,
  content_type_detected text,
  size_bytes bigint not null,
  storage_key text not null,
  duration_seconds double precision,
  detected_format text,
  audio_codec text,
  error_code text,
  error_message text,
  transcript_json jsonb,
  summary_json jsonb,
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table jobs add column if not exists status_message text;
alter table jobs add column if not exists progress_percent integer;
"""


def log(event: str, **data: object) -> None:
    print(json.dumps({"ts": datetime.now(UTC).isoformat(), "service": "worker-py", "event": event, **data}), flush=True)


async def set_status(
    connection: asyncpg.Connection,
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


async def mark_rejected(connection: asyncpg.Connection, job_id: uuid.UUID, code: str) -> None:
    messages = {
        "UNSUPPORTED_MEDIA_TYPE": "Unsupported or invalid audio container.",
        "NOT_AUDIO": "File does not contain a valid audio stream.",
        "AUDIO_DURATION_TOO_LONG": "Audio duration exceeds the 2 hour limit.",
    }
    result = await connection.execute(
        """
        update jobs set status = 'rejected', status_message = $3, progress_percent = 100, error_code = $2, error_message = $3, updated_at = now()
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


async def mark_failed(connection: asyncpg.Connection, job_id: uuid.UUID, message: str) -> None:
    error_message = message.strip() or "Unexpected worker error"
    result = await connection.execute(
        """
        update jobs set status = 'failed', status_message = $2, progress_percent = 100, error_code = 'INTERNAL_ERROR', error_message = $2, updated_at = now()
        where id = $1 and status <> 'cancelled'
        """,
        job_id,
        error_message[:1000],
    )
    if result == "UPDATE 0":
        log("job.failure_skipped_cancelled", job_id=str(job_id), message=error_message[:1000])
        return
    log("job.failed", job_id=str(job_id), message=error_message[:1000])


async def handle_job(pool: asyncpg.Pool, job_id: uuid.UUID) -> None:
    async with pool.acquire() as connection:
        row = await connection.fetchrow("select * from jobs where id = $1", job_id)
        if not row:
            log("job.missing", job_id=str(job_id))
            return
        if row["status"] == "cancelled":
            log("job.skipped_cancelled", job_id=str(job_id))
            return
        if row["status"] != "queued":
            log("job.skipped_status", job_id=str(job_id), status=row["status"])
            return
        try:
            log("job.started", job_id=str(job_id), storage_key=row["storage_key"])

            async def stage_reporter(status: str, message: str, progress_percent: int | None = None) -> None:
                await set_status(connection, job_id, status, message, progress_percent)

            async def media_reporter(metadata: dict[str, object]) -> None:
                result = await connection.execute(
                    """
                    update jobs
                    set content_type_detected = $2,
                        duration_seconds = $3,
                        detected_format = $4,
                        audio_codec = $5,
                        metadata_json = metadata_json || $6::jsonb,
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

            await cache_models_with_heartbeat(stage_reporter)
            metadata, transcript, summary = await process_audio(row["storage_key"], stage_reporter, media_reporter)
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
            if result == "UPDATE 0":
                log("job.completion_skipped_cancelled", job_id=str(job_id))
                return
            log("job.completed", job_id=str(job_id), duration_seconds=metadata["audio_duration_seconds"])
        except RuntimeError as exc:
            if str(exc) == "JOB_CANCELLED":
                log("job.stopped_cancelled", job_id=str(job_id))
                return
            await mark_failed(connection, job_id, str(exc))
        except ValueError as exc:
            await mark_rejected(connection, job_id, str(exc))
        except Exception as exc:
            await mark_failed(connection, job_id, str(exc))


async def cache_models_with_heartbeat(stage_reporter) -> None:
    await stage_reporter("validating", "Caching configured models", 8)
    cache_task = asyncio.create_task(ensure_configured_models_cached())
    elapsed_seconds = 0
    try:
        while True:
            try:
                await asyncio.wait_for(asyncio.shield(cache_task), timeout=15)
                return
            except TimeoutError:
                elapsed_seconds += 15
                await stage_reporter(
                    "validating",
                    f"Caching configured models ({elapsed_seconds / 60:.1f} min elapsed)",
                    8,
                )
    finally:
        if not cache_task.done():
            cache_task.cancel()


async def ensure_configured_models_cached() -> None:
    global _cached_model_key
    models = tuple(configured_hf_models())
    if not models or models == _cached_model_key:
        return
    async with _model_cache_lock:
        models = tuple(configured_hf_models())
        if not models or models == _cached_model_key:
            return
        log("model_cache.started", models=list(models))
        cached = await asyncio.to_thread(ensure_hf_models_cached)
        _cached_model_key = models
        log("model_cache.completed", models=cached)


async def warm_configured_models_cache() -> None:
    try:
        await ensure_configured_models_cached()
    except Exception as exc:
        log("model_cache.failed", message=str(exc))


async def requeue_interrupted_jobs(pool: asyncpg.Pool, queue: redis.Redis) -> None:
    async with pool.acquire() as connection:
        rows = await connection.fetch(
            """
            update jobs
            set status = 'queued',
                status_message = 'Requeued after worker restart',
                progress_percent = 5,
                updated_at = now()
            where status = any($1::text[])
            returning id
            """,
            ACTIVE_JOB_STATUSES,
        )
    for row in rows:
        await queue.lpush(QUEUE_NAME, str(row["id"]))
    if rows:
        log("jobs.requeued_interrupted", count=len(rows), job_ids=[str(row["id"]) for row in rows])


async def main() -> None:
    pool = await asyncpg.create_pool(DATABASE_URL)
    async with pool.acquire() as connection:
        await connection.execute(SCHEMA_SQL)
    queue = redis.from_url(REDIS_URL, decode_responses=True)
    await requeue_interrupted_jobs(pool, queue)
    if os.getenv("MODEL_CACHE_ON_STARTUP", "true").lower() in {"1", "true", "yes", "on"}:
        asyncio.create_task(warm_configured_models_cache())
    log("worker.ready", queue=QUEUE_NAME)
    try:
        while True:
            item = await queue.brpop(QUEUE_NAME, timeout=5)
            if not item:
                continue
            _, raw_job_id = item
            log("queue.received", job_id=raw_job_id, queue=QUEUE_NAME)
            await handle_job(pool, uuid.UUID(raw_job_id))
    finally:
        await queue.aclose()
        await pool.close()


if __name__ == "__main__":
    asyncio.run(main())
