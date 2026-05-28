import asyncio
import time
from typing import Any


ORDERED_PIPELINE_STAGES = ["validating", "normalizing", "transcribing", "diarizing", "aligning", "summarizing"]


async def run_with_stage_heartbeat(task: Any, on_heartbeat: Any, interval_seconds: float = 30) -> Any:
    started = time.monotonic()
    pending = asyncio.create_task(task)
    try:
        while not pending.done():
            try:
                return await asyncio.wait_for(asyncio.shield(pending), timeout=interval_seconds)
            except asyncio.TimeoutError:
                await on_heartbeat(time.monotonic() - started)
        return await pending
    finally:
        if not pending.done():
            pending.cancel()
