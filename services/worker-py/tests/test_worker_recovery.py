import uuid

import pytest

from worker.job_repository import claim_queued_job, requeue_stale_jobs
from worker.queue import RedisJobQueue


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
    def __init__(self, *, fetch_rows=None, fetchrow_result=None):
        self.fetch_rows = list(fetch_rows or [])
        self.fetchrow_result = fetchrow_result
        self.calls = []

    async def fetch(self, query, *args):
        self.calls.append(("fetch", query, args))
        if self.fetch_rows:
            return self.fetch_rows.pop(0)
        return []

    async def fetchrow(self, query, *args):
        self.calls.append(("fetchrow", query, args))
        return self.fetchrow_result


class FakeRedis:
    def __init__(self):
        self.pushed = []
        self.removed = []
        self.items = []

    async def lpush(self, name, value):
        self.pushed.append((name, value))

    async def lrem(self, name, count, value):
        self.removed.append((name, count, value))

    async def brpop(self, name, timeout):
        if not self.items:
            return None
        return name, self.items.pop(0)


@pytest.mark.asyncio
async def test_claim_queued_job_is_atomic_and_sets_worker_lease():
    job_id = uuid.uuid4()
    connection = FakeConnection(fetchrow_result={"id": job_id, "status": "validating"})

    row = await claim_queued_job(FakePool(connection), job_id, "worker-1")

    assert row["id"] == job_id
    call = connection.calls[0]
    assert call[0] == "fetchrow"
    assert "where id = $1 and status = 'queued'" in call[1]
    assert "worker_id = $2" in call[1]
    assert "heartbeat_at = now()" in call[1]
    assert "attempt_count = attempt_count + 1" in call[1]
    assert call[2] == (job_id, "worker-1")


@pytest.mark.asyncio
async def test_claim_queued_job_returns_none_when_status_changed_or_cancelled():
    job_id = uuid.uuid4()
    connection = FakeConnection(fetchrow_result=None)

    row = await claim_queued_job(FakePool(connection), job_id, "worker-1")

    assert row is None


@pytest.mark.asyncio
async def test_requeue_stale_jobs_pushes_returned_jobs_once():
    job_id = uuid.uuid4()
    connection = FakeConnection(fetch_rows=[[{"id": job_id}], []])
    redis = FakeRedis()
    queue = RedisJobQueue(redis, "audio-jobs")

    first = await requeue_stale_jobs(FakePool(connection), queue, stale_after_seconds=300)
    second = await requeue_stale_jobs(FakePool(connection), queue, stale_after_seconds=300)

    assert first == [job_id]
    assert second == []
    assert redis.pushed == [("audio-jobs", str(job_id))]
    query = connection.calls[0][1]
    assert "heartbeat_at < now() - ($1::text)::interval" in query
    assert "last_requeued_at = now()" in query
    assert connection.calls[0][2] == ("300 seconds",)


@pytest.mark.asyncio
async def test_requeue_stale_jobs_ignores_non_stale_active_jobs():
    connection = FakeConnection(fetch_rows=[[]])
    redis = FakeRedis()

    requeued = await requeue_stale_jobs(FakePool(connection), RedisJobQueue(redis, "audio-jobs"), stale_after_seconds=300)

    assert requeued == []
    assert redis.pushed == []


@pytest.mark.asyncio
async def test_redis_job_queue_wraps_list_operations():
    redis = FakeRedis()
    redis.items.append("job-1")
    queue = RedisJobQueue(redis, "audio-jobs")

    await queue.enqueue("job-2")
    item = await queue.dequeue(timeout_seconds=5)
    await queue.remove("job-3")

    assert item == "job-1"
    assert redis.pushed == [("audio-jobs", "job-2")]
    assert redis.removed == [("audio-jobs", 0, "job-3")]
