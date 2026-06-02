import json
import os
import sys
from pathlib import Path
from typing import Any

import asyncpg

_PACKAGES_DIR = Path(__file__).resolve().parents[3] / "packages"
if str(_PACKAGES_DIR) not in sys.path:
    sys.path.insert(0, str(_PACKAGES_DIR))
from db.schema import SCHEMA_SQL  # noqa: E402  (path-injected import)


DATABASE_URL = os.getenv("DATABASE_URL", "postgres://audioscratch:audioscratch@localhost:5432/audioscratch")


async def connect() -> asyncpg.Pool:
    pool = await asyncpg.create_pool(DATABASE_URL)
    async with pool.acquire() as connection:
        await connection.execute(SCHEMA_SQL)
    return pool


def parse_json(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, str):
        return json.loads(value)
    return value
