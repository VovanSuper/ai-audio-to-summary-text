from typing import Protocol


class RedisLike(Protocol):
    async def lpush(self, name: str, value: str) -> object: ...

    async def brpop(self, name: str, timeout: int) -> object: ...

    async def lrem(self, name: str, count: int, value: str) -> object: ...


class RedisJobQueue:
    def __init__(self, redis: RedisLike, name: str):
        self._redis = redis
        self.name = name

    async def enqueue(self, job_id: str) -> None:
        await self._redis.lpush(self.name, job_id)

    async def dequeue(self, timeout_seconds: int) -> str | None:
        item = await self._redis.brpop(self.name, timeout=timeout_seconds)
        if not item:
            return None
        _, raw_job_id = item
        return str(raw_job_id)

    async def remove(self, job_id: str) -> None:
        await self._redis.lrem(self.name, 0, job_id)
