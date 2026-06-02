import sys
import uuid
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "packages"))

from worker import main as worker_main


def test_worker_main_exposes_stage_error_constants():
    """Regression test: STAGE_TO_ERROR_CODE and INTERNAL_ERROR must be
    importable from worker.main so the exception handlers in handle_job can
    mark jobs failed without raising NameError."""
    import worker.job_repository as repo
    assert repo.STAGE_TO_ERROR_CODE is worker_main.STAGE_TO_ERROR_CODE, (
        "STAGE_TO_ERROR_CODE must be re-imported into worker.main, not just "
        "side-effect referenced via transitive imports"
    )
    assert repo.INTERNAL_ERROR is worker_main.INTERNAL_ERROR
    assert worker_main.INTERNAL_ERROR == "INTERNAL_ERROR"
    assert "transcribing" in worker_main.STAGE_TO_ERROR_CODE
    assert worker_main.STAGE_TO_ERROR_CODE["transcribing"] == "ASR_FAILED"


class _FakeAcquiredConnection:
    def __init__(self, claimed_row):
        self.claimed_row = claimed_row
        self.execute_calls = []
        self.acquire_calls = 0

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def execute(self, query, *args):
        self.execute_calls.append((query, args))


class _FakePool:
    def __init__(self, claimed_row):
        self.claimed_row = claimed_row
        self.acquired = _FakeAcquiredConnection(claimed_row)

    def acquire(self):
        self.acquired.acquire_calls += 1
        return self.acquired


class _FakeQueue:
    async def enqueue(self, *_args, **_kwargs):
        return None

    async def remove(self, *_args, **_kwargs):
        return None


@pytest.mark.asyncio
async def test_handle_job_marks_failed_with_stage_specific_error_code(monkeypatch):
    """When process_audio raises a RuntimeError during transcribing, the job
    must be marked failed with code=ASR_FAILED, not INTERNAL_ERROR."""
    job_id = uuid.uuid4()
    claimed = {
        "id": job_id,
        "status": "transcribing",
        "storage_key": f"uploads/{job_id}.bin",
    }
    pool = _FakePool(claimed)

    async def fake_claim(*_a, **_k):
        return claimed

    monkeypatch.setattr(worker_main, "claim_queued_job", fake_claim)

    async def fake_set_status(*_a, **_k):
        return None

    monkeypatch.setattr(worker_main, "set_status", fake_set_status)

    async def fake_process_audio(_storage_key, _stage, _media):
        # Simulate a stage transition to "transcribing" before the error.
        await _stage("transcribing", "starting", 30)
        raise RuntimeError("whisper died")

    monkeypatch.setattr(worker_main, "process_audio", fake_process_audio)

    captured = {}

    async def fake_mark_failed(connection, _job_id, message, *, code):
        captured["code"] = code
        captured["message"] = message

    monkeypatch.setattr(worker_main, "mark_failed", fake_mark_failed)
    monkeypatch.setattr(worker_main, "mark_completed", fake_mark_failed)
    monkeypatch.setattr(worker_main, "update_media_info", fake_mark_failed)

    async def no_preflight(_reporter):
        return None

    await worker_main.handle_job(pool, job_id, "worker-1", preflight=no_preflight)

    assert captured.get("code") == "ASR_FAILED", (
        f"expected ASR_FAILED for transcribing stage, got {captured.get('code')!r}. "
        "This indicates STAGE_TO_ERROR_CODE was not imported into worker.main "
        "and the exception handler raised NameError instead of marking failed."
    )
    assert "whisper died" in captured.get("message", "")
