import asyncio
import os
import socket
import uuid
from pathlib import Path

import asyncpg
import redis.asyncio as redis

from worker.job_repository import (
    INTERNAL_ERROR,
    SCHEMA_SQL,
    STAGE_TO_ERROR_CODE,
    claim_queued_job,
    cleanup_old_jobs,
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
JOB_RETENTION_SECONDS = int(os.getenv("JOB_RETENTION_SECONDS", str(7 * 24 * 3600)))
JOB_CLEANUP_INTERVAL_SECONDS = int(os.getenv("JOB_CLEANUP_INTERVAL_SECONDS", "3600"))
STORAGE_ROOT = Path(os.getenv("STORAGE_ROOT", "/data"))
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
    current_stage: dict[str, str] = {"name": "validating"}
    async with pool.acquire() as connection:
        try:
            log("job.started", job_id=str(job_id), storage_key=row["storage_key"])

            async def stage_reporter(status: str, message: str, progress_percent: int | None = None) -> None:
                current_stage["name"] = status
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
            message = str(exc)
            if message == "JOB_CANCELLED":
                log("job.stopped_cancelled", job_id=str(job_id))
                return
            code = STAGE_TO_ERROR_CODE.get(current_stage["name"], INTERNAL_ERROR)
            await mark_failed(connection, job_id, message, code=code)
        except ValueError as exc:
            await mark_rejected(connection, job_id, str(exc))
        except Exception as exc:
            code = STAGE_TO_ERROR_CODE.get(current_stage["name"], INTERNAL_ERROR)
            await mark_failed(connection, job_id, str(exc), code=code)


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


def warn_mock_in_production() -> None:
    env = (os.getenv("ENV") or os.getenv("APP_ENV") or "development").lower()
    if env not in {"prod", "production"}:
        return
    asr = (os.getenv("ASR_PROVIDER") or "mock").lower()
    dia = (os.getenv("DIARIZATION_PROVIDER") or "mock").lower()
    sumr = (os.getenv("SUMMARY_PROVIDER") or "mock").lower()
    mockish = {"mock", "none", "disabled"}
    if asr in mockish or dia in mockish or sumr in mockish:
        log(
            "worker.mock_provider_in_production",
            asr=asr,
            diarization=dia,
            summary=sumr,
            env=env,
        )


def warn_long_retention() -> None:
    """Warn at startup if retention is set to a value that will fill the storage volume."""
    if JOB_RETENTION_SECONDS <= 0:
        return
    if JOB_RETENTION_SECONDS > 30 * 24 * 3600:
        log(
            "worker.retention_long",
            retention_seconds=JOB_RETENTION_SECONDS,
            retention_days=JOB_RETENTION_SECONDS // 86400,
            message="JOB_RETENTION_SECONDS > 30 days. Consider reducing it to avoid filling the STORAGE_ROOT volume.",
        )


def warn_default_password_in_production() -> None:
    """Refuse to start in production with a default/blank password."""
    env = (os.getenv("ENV") or os.getenv("APP_ENV") or "development").lower()
    if env not in {"prod", "production"}:
        return
    password = os.getenv("POSTGRES_PASSWORD") or ""
    if password == "" or password == "audioscratch":
        raise RuntimeError(
            f"Refusing to start in ENV={env} with POSTGRES_PASSWORD={password!r}. "
            "Set a unique strong password in your environment or .env.prod."
        )


async def preflight_llm_provider() -> None:
    """One-shot reachability check for the configured LLM provider.

    Surfaces common mistakes early (e.g. SUMMARY_PROVIDER=ollama with a missing
    host-side Ollama bind, or SUMMARY_PROVIDER=lmstudio without `lms server start`).
    """
    import httpx

    provider = (os.getenv("SUMMARY_PROVIDER") or "mock").lower()
    if provider == "mock":
        return

    if provider == "ollama":
        base = (os.getenv("OLLAMA_BASE_URL") or os.getenv("LLM_BASE_URL") or "http://ollama:11434").rstrip("/")
    elif provider in {"lmstudio", "lm-studio"}:
        base = (os.getenv("LMSTUDIO_BASE_URL") or "http://host.docker.internal:1234").rstrip("/")
    elif provider in {"openai", "openai-compatible", "openai_compatible"}:
        base = (os.getenv("OPENAI_COMPAT_BASE_URL") or "http://host.docker.internal:1234").rstrip("/")
    else:
        return

    probe_url = base
    if provider == "ollama":
        probe_url = f"{base}/api/tags"
    else:
        probe_url = f"{base}/v1/models"

    try:
        async with httpx.AsyncClient(timeout=5) as client:
            response = await client.get(probe_url)
        if response.status_code >= 500:
            raise RuntimeError(
                f"LLM provider {provider} reachable at {base} but returned {response.status_code}. "
                "Check the provider is healthy."
            )
        log("preflight.llm_ok", provider=provider, base=base, status=response.status_code)
    except httpx.ConnectError as exc:
        if provider == "ollama" and "host.docker.internal" not in base and base.startswith("http://localhost"):
            raise RuntimeError(
                f"Ollama summary failed to reach {base}. From inside Docker, use "
                "http://host.docker.internal:11434 with `OLLAMA_HOST=0.0.0.0:11434` on the host."
            ) from exc
        log(
            "preflight.llm_unreachable",
            provider=provider,
            base=base,
            error=str(exc),
            message="Worker will start, but summarization will fail until the provider is reachable.",
        )
    except httpx.TimeoutException as exc:
        log("preflight.llm_timeout", provider=provider, base=base, error=str(exc))


async def retention_cleanup_loop(pool: asyncpg.Pool) -> None:
    while True:
        try:
            await asyncio.sleep(JOB_CLEANUP_INTERVAL_SECONDS)
            cleaned = await cleanup_old_jobs(pool, JOB_RETENTION_SECONDS)
            for entry in cleaned:
                job_id = entry["id"]
                storage_key = entry.get("storage_key")
                if storage_key:
                    try:
                        (STORAGE_ROOT / storage_key).unlink(missing_ok=True)
                    except OSError as exc:
                        log("cleanup.file_remove_failed", job_id=job_id, storage_key=storage_key, error=str(exc))
                metadata = entry.get("metadata_json") or {}
                normalized_key = metadata.get("normalized_storage_key")
                if isinstance(normalized_key, str) and normalized_key:
                    try:
                        (STORAGE_ROOT / normalized_key).unlink(missing_ok=True)
                    except OSError as exc:
                        log("cleanup.file_remove_failed", job_id=job_id, storage_key=normalized_key, error=str(exc))
            if cleaned:
                log("cleanup.completed", count=len(cleaned), retention_seconds=JOB_RETENTION_SECONDS)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log("cleanup.failed", error=str(exc))


async def main() -> None:
    warn_default_password_in_production()
    warn_mock_in_production()
    warn_long_retention()
    await preflight_llm_provider()
    pool = await asyncpg.create_pool(DATABASE_URL)
    async with pool.acquire() as connection:
        await connection.execute(SCHEMA_SQL)
    redis_client = redis.from_url(REDIS_URL, decode_responses=True)
    queue = RedisJobQueue(redis_client, QUEUE_NAME)
    identity = worker_id()
    await requeue_stale_jobs(pool, queue, JOB_STALE_AFTER_SECONDS)
    if os.getenv("MODEL_CACHE_ON_STARTUP", "true").lower() in {"1", "true", "yes", "on"}:
        asyncio.create_task(warm_configured_models_cache())
    if JOB_RETENTION_SECONDS > 0 and JOB_CLEANUP_INTERVAL_SECONDS > 0:
        asyncio.create_task(retention_cleanup_loop(pool))
    log("worker.ready", queue=QUEUE_NAME, retention_seconds=JOB_RETENTION_SECONDS)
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
