import pytest
from fastapi.responses import JSONResponse

from app.main import SlidingWindowRateLimiter


def test_rate_limiter_allows_under_limit():
    clock = [100.0]
    limiter = SlidingWindowRateLimiter(max_requests=3, window_seconds=10, clock=lambda: clock[0])

    assert limiter.check() is None
    assert limiter.check() is None
    assert limiter.check() is None


def test_rate_limiter_blocks_over_limit_with_top_level_error_shape():
    clock = [100.0]
    limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=10, clock=lambda: clock[0])

    assert limiter.check() is None
    assert limiter.check() is None
    response = limiter.check()
    assert response is not None
    assert isinstance(response, JSONResponse)
    assert response.status_code == 429
    assert response.headers["retry-after"] == "10"
    body = response.body.decode() if isinstance(response.body, bytes) else response.body
    import json
    payload = json.loads(body)
    assert "error" in payload, "top-level error shape expected (not FastAPI's {detail: ...})"
    assert "detail" not in payload
    assert payload["error"]["code"] == "RATE_LIMITED"
    assert payload["error"]["details"]["limit"] == 2
    assert payload["error"]["details"]["window_seconds"] == 10
    assert payload["error"]["details"]["retry_after_seconds"] == 10


def test_rate_limiter_resets_after_window():
    clock = [100.0]
    limiter = SlidingWindowRateLimiter(max_requests=1, window_seconds=10, clock=lambda: clock[0])

    assert limiter.check() is None
    assert limiter.check() is not None

    clock[0] += 11
    assert limiter.check() is None


def test_rate_limiter_rejects_zero_or_negative_config():
    with pytest.raises(ValueError):
        SlidingWindowRateLimiter(max_requests=0, window_seconds=10)
    with pytest.raises(ValueError):
        SlidingWindowRateLimiter(max_requests=1, window_seconds=0)


def test_rate_limiter_reset_clears_state():
    clock = [100.0]
    limiter = SlidingWindowRateLimiter(max_requests=1, window_seconds=10, clock=lambda: clock[0])

    assert limiter.check() is None
    assert limiter.check() is not None
    limiter.reset()
    assert limiter.check() is None
