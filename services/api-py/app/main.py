import os
import re
import uuid
import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, AsyncIterator

import redis.asyncio as redis
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.db import connect, parse_json
from app.queue import RedisJobQueue


MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_BYTES", str(50 * 1024 * 1024)))
QUEUE_NAME = os.getenv("QUEUE_NAME", "audio-jobs")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
STORAGE_ROOT = Path(os.getenv("STORAGE_ROOT", "/data"))
ACTIVE_JOB_STATUSES = ["queued", "validating", "normalizing", "transcribing", "diarizing", "aligning", "summarizing"]


@asynccontextmanager
async def lifespan(api: FastAPI) -> AsyncIterator[None]:
    api.state.db = await connect()
    api.state.redis = redis.from_url(REDIS_URL, decode_responses=True)
    api.state.job_queue = RedisJobQueue(api.state.redis, QUEUE_NAME)
    (STORAGE_ROOT / "uploads").mkdir(parents=True, exist_ok=True)
    try:
        yield
    finally:
        await api.state.redis.aclose()
        await api.state.db.close()


app = FastAPI(title="AudioScratch2 Python API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def error_response(code: str, message: str, status_code: int, details: dict | None = None) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": code, "message": message, "details": details or {}}},
    )


def safe_display_filename(filename: str) -> str:
    return re.split(r"[\\/]", filename)[-1] or "audio"


def log(event: str, **data: object) -> None:
    print(json.dumps({"ts": datetime.now(UTC).isoformat(), "service": "api-py", "event": event, **data}), flush=True)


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
    return {"ok": True, "runtime": "python"}


@app.post("/v1/audio-jobs", status_code=202)
async def create_audio_job(file: UploadFile = File(...)) -> dict:
    if not file.filename:
        raise HTTPException(status_code=400, detail="FILE_MISSING")

    job_id = uuid.uuid4()
    upload_path = STORAGE_ROOT / "uploads" / f"{job_id}.bin"
    size = 0

    with upload_path.open("wb") as output:
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > MAX_UPLOAD_BYTES:
                upload_path.unlink(missing_ok=True)
                log("upload.too_large", job_id=str(job_id), size_bytes=size, max_bytes=MAX_UPLOAD_BYTES)
                return error_response(
                    "FILE_TOO_LARGE",
                    "Audio file must be 50 MiB or smaller.",
                    413,
                    {"max_bytes": MAX_UPLOAD_BYTES},
                )
            output.write(chunk)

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

    await app.state.job_queue.enqueue(str(job_id))
    log("job.queued", job_id=str(job_id), filename=safe_display_filename(file.filename), size_bytes=size, queue=QUEUE_NAME)

    return job_created_payload(job_id, row["created_at"])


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
    percent_by_status = {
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
    return {
        "job_id": str(row["id"]),
        "status": row["status"],
        "progress": {
            "stage": row["status"],
            "percent": row["progress_percent"] if row["progress_percent"] is not None else percent_by_status.get(row["status"], 0),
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
            (STORAGE_ROOT / storage_key).unlink(missing_ok=True)
        log("job.deleted", job_id=str(job_id))
        return {"job_id": str(job_id), "status": "deleted"}
    return error_response("JOB_NOT_FOUND", "Cannot cancel or delete job in current state.", 409)
