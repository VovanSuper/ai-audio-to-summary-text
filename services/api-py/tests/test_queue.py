import pytest

from app.queue import RedisJobQueue


class FakeRedis:
    def __init__(self):
        self.pushed = []
        self.removed = []

    async def lpush(self, name, value):
        self.pushed.append((name, value))

    async def lrem(self, name, count, value):
        self.removed.append((name, count, value))


@pytest.mark.asyncio
async def test_redis_job_queue_wraps_api_enqueue_and_remove():
    redis = FakeRedis()
    queue = RedisJobQueue(redis, "audio-jobs")

    await queue.enqueue("job-1")
    await queue.remove("job-2")

    assert redis.pushed == [("audio-jobs", "job-1")]
    assert redis.removed == [("audio-jobs", 0, "job-2")]
