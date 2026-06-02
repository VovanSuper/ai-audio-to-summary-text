import os
import re
import time
import uuid
import json
import logging
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, AsyncIterator

import aiofiles
import redis.asyncio as redis
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.db import connect, parse_json
from app.queue import RedisJobQueue


def _parse_int_env(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or raw == "":
        return default
    try:
        value = int(raw)
        if value <= 0:
            raise ValueError
        return value
    except ValueError:
        raise RuntimeError(f"{name} must be a positive integer, got {raw!r}") from None


MAX_UPLOAD_BYTES = _parse_int_env("MAX_UPLOAD_BYTES", 50 * 1024 * 1024)
QUEUE_NAME = os.getenv("QUEUE_NAME", "audio-jobs")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
STORAGE_ROOT = Path(os.getenv("STORAGE_ROOT", "/data"))
ALLOWED_ORIGINS = [origin.strip() for origin in os.getenv("API_ALLOWED_ORIGINS", "").split(",") if origin.strip()] or [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]
ACTIVE_JOB_STATUSES = ["queued", "validating", "normalizing", "transcribing", "diarizing", "aligning", "summarizing"]
PERCENT_BY_STATUS = {
    "queued": 5,
    "validating": 10,
    "normalizing": 25,
    "transcribing": 45,
    "diarizing": 60,
    "aligning": 70,
    "summarizing": 85,
    "completed": 100,
    "rejected": 100,
    "failed": 100,
    "cancelled": 100,
}

_logger = logging.getLogger("api-py")
logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"), format="%(message)s")


def _warn_default_password_in_production() -> None:
    env = (os.getenv("ENV") or os.getenv("APP_ENV") or "development").lower()
    if env not in {"prod", "production"}:
        return
    password = os.getenv("POSTGRES_PASSWORD") or ""
    if password == "" or password == "audioscratch":
        raise RuntimeError(
            f"Refusing to start in ENV={env} with POSTGRES_PASSWORD={password!r}. "
            "Set a unique strong password in your environment or .env.prod."
        )


@asynccontextmanager
async def lifespan(api: FastAPI) -> AsyncIterator[None]:
    _warn_default_password_in_production()
    db = await connect()
    redis_client = redis.from_url(REDIS_URL, decode_responses=True)
    job_queue = RedisJobQueue(redis_client, QUEUE_NAME)
    api.state.db = db
    api.state.redis = redis_client
    api.state.job_queue = job_queue
    (STORAGE_ROOT / "uploads").mkdir(parents=True, exist_ok=True)
    try:
        yield
    finally:
        await redis_client.aclose()
        await db.close()


app = FastAPI(title="AudioScratch2 Python API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Last-resort handler so unhandled exceptions return a structured error response.

    Per-route handlers should raise HTTPException for expected errors; this
    only fires for unexpected exceptions (DB outage, programming bugs).
    """
    logging.getLogger("api-py").exception(
        json.dumps(
            {
                "ts": datetime.now(UTC).isoformat(),
                "service": "api-py",
                "event": "request.error",
                "path": request.url.path,
                "method": request.method,
                "message": str(exc),
                "type": type(exc).__name__,
            }
        )
    )
    return JSONResponse(
        status_code=500,
        content={"error": {"code": "INTERNAL_ERROR", "message": "Internal server error"}},
    )


UPLOAD_RATE_LIMIT_MAX = _parse_int_env("UPLOAD_RATE_LIMIT_MAX", 5)
UPLOAD_RATE_LIMIT_WINDOW_SECONDS = _parse_int_env("UPLOAD_RATE_LIMIT_WINDOW_SECONDS", 60)


class SlidingWindowRateLimiter:
    """Simple monotonic-clock sliding window. Testable by injecting a clock.

    Returns an `error_response` (JSONResponse) when the limit is exceeded so
    callers can return it directly — this keeps the documented top-level
    `{"error": {...}}` shape, instead of FastAPI's default HTTPException
    wrapping (`{"detail": {"error": {...}}}`).
    """

    def __init__(self, *, max_requests: int, window_seconds: int, clock=None) -> None:
        if max_requests < 1:
            raise ValueError("max_requests must be >= 1")
        if window_seconds < 1:
            raise ValueError("window_seconds must be >= 1")
        self._max = max_requests
        self._window = window_seconds
        self._clock = clock or time.monotonic
        self._timestamps: list[float] = []

    def check(self) -> JSONResponse | None:
        """Record a hit. Returns a 429 JSONResponse if over the limit, else None."""
        now = self._clock()
        cutoff = now - self._window
        while self._timestamps and self._timestamps[0] < cutoff:
            self._timestamps.pop(0)
        if len(self._timestamps) >= self._max:
            retry_after = max(1, int(self._timestamps[0] + self._window - now))
            response = error_response(
                "RATE_LIMITED",
                f"Too many uploads; limit is {self._max} per {self._window}s.",
                429,
                {
                    "retry_after_seconds": retry_after,
                    "limit": self._max,
                    "window_seconds": self._window,
                },
            )
            response.headers["retry-after"] = str(retry_after)
            return response
        self._timestamps.append(now)
        return None

    def reset(self) -> None:
        self._timestamps.clear()


_upload_limiter = SlidingWindowRateLimiter(
    max_requests=UPLOAD_RATE_LIMIT_MAX,
    window_seconds=UPLOAD_RATE_LIMIT_WINDOW_SECONDS,
)


def _enforce_upload_rate_limit() -> JSONResponse | None:
    return _upload_limiter.check()


@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    request.state.request_id = request_id
    response = await call_next(request)
    response.headers["x-request-id"] = request_id
    return response


def error_response(code: str, message: str, status_code: int, details: dict | None = None) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": code, "message": message, "details": details or {}}},
    )


def safe_display_filename(filename: str) -> str:
    return re.split(r"[\\/]", filename)[-1] or "audio"


def log(event: str, **data: object) -> None:
    _logger.info(json.dumps({"ts": datetime.now(UTC).isoformat(), "service": "api-py", "event": event, **data}))


def artifact_storage_keys(row: Any) -> set[str]:
    keys: set[str] = set()
    storage_key = row["storage_key"]
    if storage_key:
        keys.add(storage_key)
    metadata = parse_json(row["metadata_json"]) or {}
    normalized_key = metadata.get("normalized_storage_key")
    if isinstance(normalized_key, str) and normalized_key:
        keys.add(normalized_key)
    keys.add(f"normalized/{row['id']}.wav")
    return keys


def job_created_payload(job_id: uuid.UUID, created_at: datetime, status: str = "queued") -> dict[str, Any]:
    return {
        "job_id": str(job_id),
        "status": status,
        "created_at": created_at.isoformat(),
        "links": {
            "status": f"/v1/audio-jobs/{job_id}",
            "result": f"/v1/audio-jobs/{job_id}/result",
        },
    }


@app.get("/healthz")
async def healthz() -> dict:
    try:
        async with app.state.db.acquire() as connection:
            await connection.execute("select 1")
        await app.state.redis.ping()
        return {"ok": True, "runtime": "python"}
    except Exception as exc:
        return JSONResponse(status_code=503, content={"ok": False, "runtime": "python", "error": str(exc)})


@app.post("/v1/audio-jobs", status_code=202)
async def create_audio_job(request: Request, file: UploadFile = File(...)) -> dict:
    if not file.filename:
        raise HTTPException(status_code=400, detail="FILE_MISSING")
    rate_limited = _enforce_upload_rate_limit()
    if rate_limited is not None:
        return rate_limited

    content_length = request.headers.get("content-length")
    if content_length and int(content_length) > MAX_UPLOAD_BYTES:
        log("upload.too_large_precheck", size_bytes=int(content_length), max_bytes=MAX_UPLOAD_BYTES)
        return error_response(
            "FILE_TOO_LARGE",
            "Audio file must be 50 MiB or smaller.",
            413,
            {"max_bytes": MAX_UPLOAD_BYTES},
        )

    job_id = uuid.uuid4()
    upload_path = STORAGE_ROOT / "uploads" / f"{job_id}.bin"
    size = 0
    enqueued = False
    row: Any = None

    try:
        async with aiofiles.open(upload_path, "wb") as output:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    await output.close()
                    upload_path.unlink(missing_ok=True)
                    log("upload.too_large", job_id=str(job_id), size_bytes=size, max_bytes=MAX_UPLOAD_BYTES)
                    return error_response(
                        "FILE_TOO_LARGE",
                        "Audio file must be 50 MiB or smaller.",
                        413,
                        {"max_bytes": MAX_UPLOAD_BYTES},
                    )
                await output.write(chunk)

        try:
            async with app.state.db.acquire() as connection:
                row = await connection.fetchrow(
                    """
                    insert into jobs (id, status, original_filename, content_type_reported, size_bytes, storage_key)
                    values ($1, 'queued', $2, $3, $4, $5)
                    returning created_at
                    """,
                    job_id,
                    safe_display_filename(file.filename),
                    file.content_type,
                    size,
                    f"uploads/{job_id}.bin",
                )
        except Exception as db_exc:
            upload_path.unlink(missing_ok=True)
            log("upload.db_insert_failed", job_id=str(job_id), error=str(db_exc))
            return error_response("DB_ERROR", "Failed to record audio job.", 500)

        try:
            await app.state.job_queue.enqueue(str(job_id))
            enqueued = True
        except Exception as queue_exc:
            async with app.state.db.acquire() as connection:
                await connection.execute("delete from jobs where id = $1", job_id)
            upload_path.unlink(missing_ok=True)
            log("upload.queue_failed", job_id=str(job_id), error=str(queue_exc))
            return error_response("QUEUE_ERROR", "Failed to enqueue audio job.", 503)

        log("job.queued", job_id=str(job_id), filename=safe_display_filename(file.filename), size_bytes=size, queue=QUEUE_NAME)
        return job_created_payload(job_id, row["created_at"])
    except Exception:
        if not enqueued and row is None:
            upload_path.unlink(missing_ok=True)
        if row is not None and not enqueued:
            try:
                async with app.state.db.acquire() as connection:
                    await connection.execute("delete from jobs where id = $1", job_id)
            except Exception:
                pass
        raise


@app.get("/v1/audio-jobs/latest-active")
async def get_latest_active_audio_job() -> dict:
    async with app.state.db.acquire() as connection:
        row = await connection.fetchrow(
            """
            select id, status, created_at from jobs
            where status = any($1::text[])
            order by created_at desc
            limit 1
            """,
            ACTIVE_JOB_STATUSES,
        )
    if not row:
        return error_response("JOB_NOT_FOUND", "No active job was found.", 404)
    return job_created_payload(row["id"], row["created_at"], row["status"])


@app.get("/v1/audio-jobs/{job_id}")
async def get_audio_job(job_id: uuid.UUID) -> dict:
    async with app.state.db.acquire() as connection:
        row = await connection.fetchrow("select * from jobs where id = $1", job_id)
    if not row:
        return error_response("JOB_NOT_FOUND", "Job was not found.", 404)
    return {
        "job_id": str(row["id"]),
        "status": row["status"],
        "progress": {
            "stage": row["status"],
            "percent": row["progress_percent"] if row["progress_percent"] is not None else PERCENT_BY_STATUS.get(row["status"], 0),
            "message": row["status_message"] or row["status"].replace("_", " ").title(),
        },
        "file": {
            "original_filename": row["original_filename"],
            "size_bytes": row["size_bytes"],
            "duration_seconds": row["duration_seconds"],
            "detected_format": row["detected_format"],
            "audio_codec": row["audio_codec"],
        },
        "created_at": row["created_at"].isoformat(),
        "updated_at": row["updated_at"].isoformat(),
        "error": None
        if not row["error_code"]
        else {"code": row["error_code"], "message": row["error_message"]},
    }


@app.get("/v1/audio-jobs/{job_id}/result")
async def get_audio_job_result(job_id: uuid.UUID) -> dict:
    async with app.state.db.acquire() as connection:
        row = await connection.fetchrow("select * from jobs where id = $1", job_id)
    if not row:
        return error_response("JOB_NOT_FOUND", "Job was not found.", 404)
    if row["status"] != "completed":
        return error_response("JOB_NOT_COMPLETE", "Job is not complete yet.", 409)
    return {
        "job_id": str(row["id"]),
        "status": "completed",
        "summary": parse_json(row["summary_json"]),
        "transcript": parse_json(row["transcript_json"]),
        "metadata": parse_json(row["metadata_json"]),
    }


@app.delete("/v1/audio-jobs/{job_id}")
async def delete_audio_job(job_id: uuid.UUID) -> dict:
    async with app.state.db.acquire() as connection:
        row = await connection.fetchrow("select id, status, storage_key, metadata_json from jobs where id = $1", job_id)
    if not row:
        return error_response("JOB_NOT_FOUND", "Job was not found.", 404)
    cancellable = {"queued", "validating", "normalizing", "transcribing", "diarizing", "aligning", "summarizing"}
    if row["status"] in cancellable:
        async with app.state.db.acquire() as connection:
            result = await connection.execute(
                "update jobs set status = 'cancelled', status_message = 'Cancelled by user', progress_percent = 100, updated_at = now() where id = $1 and status = any($2::text[])",
                job_id,
                list(cancellable),
            )
        if result == "UPDATE 0":
            return error_response("JOB_STATE_CHANGED", "Job state changed before it could be cancelled.", 409)
        await app.state.job_queue.remove(str(job_id))
        log("job.cancelled", job_id=str(job_id))
        return {"job_id": str(job_id), "status": "cancelled"}
    if row["status"] in {"completed", "rejected", "failed"}:
        async with app.state.db.acquire() as connection:
            await connection.execute("delete from jobs where id = $1", job_id)
        for storage_key in artifact_storage_keys(row):
            try:
                (STORAGE_ROOT / storage_key).unlink(missing_ok=True)
            except OSError as exc:
                log("delete.file_remove_failed", job_id=str(job_id), storage_key=storage_key, error=str(exc))
        log("job.deleted", job_id=str(job_id))
        return {"job_id": str(job_id), "status": "deleted"}
    return error_response("JOB_NOT_CANCELLABLE", "Cannot cancel or delete job in current state.", 409)
