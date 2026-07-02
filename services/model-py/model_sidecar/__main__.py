import json
import argparse
import os
import socket
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

from .model_cache import main as run_model_cache
from .worker import ensure_model_group, serve_forever


def parse_tcp_endpoint(raw_url: str, *, default_port: int) -> tuple[str, int]:
    parsed = urlparse(raw_url)
    if not parsed.hostname:
        raise ValueError(f"URL has no hostname: {raw_url}")
    return parsed.hostname, parsed.port or default_port


def run_healthcheck() -> None:
    host, port = parse_tcp_endpoint(os.environ.get("REDIS_URL", "redis://redis:6379/0"), default_port=6379)
    with socket.create_connection((host, port), timeout=2):
        pass


def emit_ready() -> None:
    print(json.dumps({
        "ts": datetime.now(timezone.utc).isoformat(),
        "service": "model-py",
        "event": "model.ready",
        "mode": os.environ.get("MODEL_SIDECAR_MODE", "stream"),
        "postgres_access": False,
    }))


def serve() -> None:
    import redis

    redis_url = os.environ.get("REDIS_URL", "redis://redis:6379/0")
    redis_client = redis.from_url(redis_url, decode_responses=True)
    ensure_model_group(redis_client)
    emit_ready()
    serve_forever(redis_client, consumer=f"{os.getpid()}-{int(time.time() * 1000)}")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--healthcheck", action="store_true")
    parser.add_argument("--serve", action="store_true")
    args = parser.parse_args(argv)

    if args.healthcheck:
        run_healthcheck()
        return
    if args.serve:
        serve()
        return
    run_model_cache()


if __name__ == "__main__":
    main()
