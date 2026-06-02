import os
import uuid

import pytest

from worker.job_repository import STAGE_TO_ERROR_CODE, cleanup_old_jobs
from worker.main import warn_default_password_in_production, warn_long_retention


class FakeAcquire:
    def __init__(self, connection):
        self.connection = connection

    async def __aenter__(self):
        return self.connection

    async def __aexit__(self, exc_type, exc, traceback):
        return False


class FakePool:
    def __init__(self, connection):
        self.connection = connection

    def acquire(self):
        return FakeAcquire(self.connection)


class FakeConnection:
    def __init__(self, rows):
        self.rows = list(rows)
        self.calls = []

    async def fetch(self, query, *args):
        self.calls.append((query, args))
        return self.rows


@pytest.mark.asyncio
async def test_cleanup_old_jobs_returns_storage_keys_for_each_deleted_row():
    job_id = uuid.uuid4()
    rows = [
        {
            "id": job_id,
            "storage_key": f"uploads/{job_id}.bin",
            "metadata_json": '{"normalized_storage_key": "normalized/abc.wav"}',
        }
    ]
    connection = FakeConnection(rows=rows)

    cleaned = await cleanup_old_jobs(FakePool(connection), retention_seconds=3600)

    assert len(cleaned) == 1
    assert cleaned[0]["id"] == str(job_id)
    assert cleaned[0]["storage_key"] == f"uploads/{job_id}.bin"
    assert cleaned[0]["metadata_json"] == {"normalized_storage_key": "normalized/abc.wav"}
    call = connection.calls[0]
    assert "status in ('completed', 'rejected', 'failed')" in call[0]
    assert call[1] == ("3600 seconds",)


@pytest.mark.asyncio
async def test_cleanup_old_jobs_handles_null_metadata():
    rows = [{"id": uuid.uuid4(), "storage_key": None, "metadata_json": None}]
    connection = FakeConnection(rows=rows)

    cleaned = await cleanup_old_jobs(FakePool(connection), retention_seconds=60)

    assert cleaned == [
        {"id": str(rows[0]["id"]), "storage_key": None, "metadata_json": None}
    ]


def test_warn_default_password_in_production_raises_on_default(monkeypatch):
    monkeypatch.setenv("ENV", "production")
    monkeypatch.setenv("POSTGRES_PASSWORD", "audioscratch")
    with pytest.raises(RuntimeError, match="POSTGRES_PASSWORD"):
        warn_default_password_in_production()


def test_warn_default_password_in_production_raises_on_blank(monkeypatch):
    monkeypatch.setenv("ENV", "production")
    monkeypatch.setenv("POSTGRES_PASSWORD", "")
    with pytest.raises(RuntimeError, match="POSTGRES_PASSWORD"):
        warn_default_password_in_production()


def test_warn_default_password_in_production_passes_in_dev(monkeypatch):
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("POSTGRES_PASSWORD", "audioscratch")
    warn_default_password_in_production()


def test_warn_default_password_in_production_passes_with_strong_password(monkeypatch):
    monkeypatch.setenv("ENV", "production")
    monkeypatch.setenv("POSTGRES_PASSWORD", "x" * 24)
    warn_default_password_in_production()


def test_stage_to_error_code_covers_all_pipeline_stages():
    expected = {
        "validating": "AUDIO_DECODE_FAILED",
        "normalizing": "AUDIO_DECODE_FAILED",
        "transcribing": "ASR_FAILED",
        "diarizing": "DIARIZATION_FAILED",
        "aligning": "ALIGNMENT_FAILED",
        "summarizing": "SUMMARY_FAILED",
    }
    assert STAGE_TO_ERROR_CODE == expected


def _has_event(caplog, event_name):
    import json
    for record in caplog.records:
        try:
            payload = json.loads(record.getMessage())
        except (TypeError, ValueError):
            continue
        if isinstance(payload, dict) and payload.get("event") == event_name:
            return True
    return False


def test_warn_long_retention_quiet_for_under_30_days(monkeypatch, caplog):
    import logging
    caplog.set_level(logging.INFO, logger="worker-py")
    monkeypatch.setattr("worker.main.JOB_RETENTION_SECONDS", 7 * 24 * 3600)
    warn_long_retention()
    assert not _has_event(caplog, "worker.retention_long")


def test_warn_long_retention_warns_above_30_days(monkeypatch, caplog):
    import logging
    caplog.set_level(logging.INFO, logger="worker-py")
    monkeypatch.setattr("worker.main.JOB_RETENTION_SECONDS", 60 * 24 * 3600)
    warn_long_retention()
    assert _has_event(caplog, "worker.retention_long")


def test_warn_long_retention_quiet_when_disabled(monkeypatch, caplog):
    import logging
    caplog.set_level(logging.INFO, logger="worker-py")
    monkeypatch.setattr("worker.main.JOB_RETENTION_SECONDS", 0)
    warn_long_retention()
    assert not _has_event(caplog, "worker.retention_long")
