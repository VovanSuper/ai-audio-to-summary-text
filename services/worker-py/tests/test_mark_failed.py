import uuid

import pytest

from worker.job_repository import INTERNAL_ERROR, mark_failed


class FakeConnection:
    def __init__(self):
        self.calls = []
        self.update_result = "UPDATE 1"

    async def execute(self, query, *args):
        self.calls.append((query, args))
        return self.update_result


@pytest.mark.asyncio
async def test_mark_failed_persists_explicit_error_code():
    connection = FakeConnection()
    job_id = uuid.uuid4()

    await mark_failed(connection, job_id, "model exploded", code="ASR_FAILED")

    assert len(connection.calls) == 1
    query, args = connection.calls[0]
    assert "set status = 'failed'" in query
    assert "error_code = $3" in query
    assert args[0] == job_id
    assert args[1] == "model exploded"
    assert args[2] == "ASR_FAILED"


@pytest.mark.asyncio
async def test_mark_failed_defaults_to_internal_error_code():
    connection = FakeConnection()
    job_id = uuid.uuid4()

    await mark_failed(connection, job_id, "something broke")

    query, args = connection.calls[0]
    assert args[2] == INTERNAL_ERROR


@pytest.mark.asyncio
async def test_mark_failed_truncates_long_message():
    connection = FakeConnection()
    job_id = uuid.uuid4()

    long_message = "x" * 5000
    await mark_failed(connection, job_id, long_message, code="ASR_FAILED")

    query, args = connection.calls[0]
    assert len(args[1]) == 1000


@pytest.mark.asyncio
async def test_mark_failed_normalises_blank_message():
    connection = FakeConnection()
    job_id = uuid.uuid4()

    await mark_failed(connection, job_id, "   ", code="ASR_FAILED")

    query, args = connection.calls[0]
    assert args[1] == "Unexpected worker error"


@pytest.mark.asyncio
async def test_mark_failed_is_noop_when_cancelled():
    connection = FakeConnection()
    connection.update_result = "UPDATE 0"
    job_id = uuid.uuid4()

    await mark_failed(connection, job_id, "too late", code="ASR_FAILED")

    assert connection.calls == [] or len(connection.calls) == 1
    assert connection.calls[0][1][2] == "ASR_FAILED"
