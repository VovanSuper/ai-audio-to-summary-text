import importlib
import sys

import pytest


def test_model_sidecar_imports_no_postgres_drivers():
    before = set(sys.modules)
    importlib.import_module("model_sidecar.contracts")

    forbidden = {"asyncpg", "psycopg", "psycopg2", "pg8000"}
    assert forbidden.isdisjoint(set(sys.modules) - before)


def test_validate_model_task_requires_normalized_storage_key():
    from model_sidecar.contracts import validate_model_task

    with pytest.raises(ValueError, match="normalized_storage_key"):
        validate_model_task({"type": "model.asr_diarize"})


def test_build_mock_result_returns_asr_and_diarization_payloads():
    from model_sidecar.contracts import build_mock_result, validate_model_task

    task = validate_model_task({
        "type": "model.asr_diarize",
        "normalized_storage_key": "normalized/job-1.wav",
        "asr_model": "mock-asr",
        "diarization_model": "mock-dia",
    })
    result = build_mock_result("job-1", task)

    assert result["type"] == "model.result"
    assert result["status"] == "ok"
    assert result["asr_json"]["words"][0]["text"] == "hello"
    assert result["diarization_json"]["turns"][0]["speaker"] == "Speaker 1"


def test_retryable_resource_failure_result_is_transient():
    from model_sidecar.contracts import build_retryable_error

    result = build_retryable_error("MODEL_OOM", "out of memory", resume_stage="diarizing")

    assert result["status"] == "retryable_error"
    assert result["error"] == {
        "code": "MODEL_OOM",
        "message": "out of memory",
        "transient": True,
        "resume_stage": "diarizing",
    }


def test_parse_tcp_endpoint_uses_default_redis_port():
    from model_sidecar.__main__ import parse_tcp_endpoint

    assert parse_tcp_endpoint("redis://redis/0", default_port=6379) == ("redis", 6379)


def test_parse_tcp_endpoint_reads_explicit_redis_port():
    from model_sidecar.__main__ import parse_tcp_endpoint

    assert parse_tcp_endpoint("redis://redis:6380/0", default_port=6379) == ("redis", 6380)
