import json
from datetime import datetime, timezone


def main() -> None:
    print(json.dumps({
        "ts": datetime.now(timezone.utc).isoformat(),
        "service": "model-py",
        "event": "model.ready",
        "mode": "mock",
        "postgres_access": False,
    }))


if __name__ == "__main__":
    main()
