import asyncio
import os
import socket
import uuid

import asyncpg
import redis.asyncio as redis

from worker.job_repository import (
    SCHEMA_SQL,
    claim_queued_job,
    log,
    mark_completed,
    mark_failed,
    mark_rejected,
    requeue_stale_jobs,
    set_status,
    update_media_info,
)
from worker.model_cache import configured_hf_models, ensure_hf_models_cached
from worker.pipeline import process_audio
from worker.queue import RedisJobQueue


DATABASE_URL = os.getenv("DATABASE_URL", "postgres://audioscratch:audioscratch@localhost:5432/audioscratch")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
QUEUE_NAME = os.getenv("QUEUE_NAME", "audio-jobs")
JOB_STALE_AFTER_SECONDS = int(os.getenv("JOB_STALE_AFTER_SECONDS", "300"))
_cached_model_key: tuple[str, ...] | None = None
_model_cache_lock = asyncio.Lock()

def worker_id() -> str:
    return f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4()}"


async def handle_job(
    pool: asyncpg.Pool,
    job_id: uuid.UUID,
    worker_identity: str,
    preflight=None,
) -> None:
    row = await claim_queued_job(pool, job_id, worker_identity)
    if not row:
        log("job.skipped_unclaimed", job_id=str(job_id))
        return
    async with pool.acquire() as connection:
        try:
            log("job.started", job_id=str(job_id), storage_key=row["storage_key"])

            async def stage_reporter(status: str, message: str, progress_percent: int | None = None) -> None:
                await set_status(connection, job_id, status, message, progress_percent)

            async def media_reporter(metadata: dict[str, object]) -> None:
                await update_media_info(connection, job_id, metadata)

            await (preflight or cache_models_with_heartbeat)(stage_reporter)
            metadata, transcript, summary = await process_audio(row["storage_key"], stage_reporter, media_reporter)
            if not await mark_completed(connection, job_id, metadata, transcript, summary):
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


async def main() -> None:
    pool = await asyncpg.create_pool(DATABASE_URL)
    async with pool.acquire() as connection:
        await connection.execute(SCHEMA_SQL)
    redis_client = redis.from_url(REDIS_URL, decode_responses=True)
    queue = RedisJobQueue(redis_client, QUEUE_NAME)
    identity = worker_id()
    await requeue_stale_jobs(pool, queue, JOB_STALE_AFTER_SECONDS)
    if os.getenv("MODEL_CACHE_ON_STARTUP", "true").lower() in {"1", "true", "yes", "on"}:
        asyncio.create_task(warm_configured_models_cache())
    log("worker.ready", queue=QUEUE_NAME)
    try:
        while True:
            raw_job_id = await queue.dequeue(timeout_seconds=5)
            if not raw_job_id:
                continue
            log("queue.received", job_id=raw_job_id, queue=QUEUE_NAME)
            await handle_job(pool, uuid.UUID(raw_job_id), identity)
    finally:
        await redis_client.aclose()
        await pool.close()


if __name__ == "__main__":
    asyncio.run(main())
