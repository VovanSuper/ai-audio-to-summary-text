"""Single source of truth for the AudioScratch2 database schema.

The SQL file lives at packages/db/schema.sql and is loaded at runtime by both
the Python services (api-py, worker-py) and the TypeScript services
(api-ts, worker-ts) to guarantee identical DDL across runtimes.
"""

from __future__ import annotations

from pathlib import Path

SCHEMA_SQL_PATH = Path(__file__).parent / "schema.sql"

SCHEMA_SQL: str = SCHEMA_SQL_PATH.read_text(encoding="utf-8")
