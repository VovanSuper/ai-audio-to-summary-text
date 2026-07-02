from pathlib import Path

import pytest


def model_task(storage_key="normalized/job-1.wav"):
    return {
        "type": "model.asr_diarize",
        "normalized_storage_key": storage_key,
        "asr_model": "test-asr",
        "diarization_model": "test-dia",
    }


def test_run_model_task_uses_configured_providers_and_assigns_speakers(monkeypatch, tmp_path):
    from model_sidecar import inference

    monkeypatch.setenv("ASR_PROVIDER", "faster-whisper")
    monkeypatch.setenv("DIARIZATION_PROVIDER", "pyannote")
    audio = tmp_path / "normalized" / "job-1.wav"
    audio.parent.mkdir()
    audio.write_bytes(b"RIFF")
    calls = []

    def fake_transcribe(path: Path, task):
        calls.append(("asr", path, task["asr_model"]))
        return [
            {
                "start": 0.0,
                "end": 2.0,
                "text": "hello world",
                "words": [
                    {"start": 0.0, "end": 0.5, "word": "hello", "speaker": "UNKNOWN_SPEAKER"},
                    {"start": 1.0, "end": 1.5, "word": "world", "speaker": "UNKNOWN_SPEAKER"},
                ],
            }
        ]

    def fake_diarize(path: Path, task):
        calls.append(("dia", path, task["diarization_model"]))
        return [
            {"start": 0.0, "end": 0.75, "speaker": "SPEAKER_00"},
            {"start": 0.75, "end": 2.0, "speaker": "SPEAKER_01"},
        ]

    result = inference.run_model_task(
        model_task(),
        storage_root=tmp_path,
        transcribe=fake_transcribe,
        diarize=fake_diarize,
    )

    assert calls == [
        ("asr", audio, "test-asr"),
        ("dia", audio, "test-dia"),
    ]
    assert result["status"] == "ok"
    assert result["asr_json"]["provider"] == "faster-whisper"
    assert result["asr_json"]["model"] == "test-asr"
    assert result["asr_json"]["words"] == [
        {"start": 0.0, "end": 0.5, "text": "hello", "speaker": "SPEAKER_00"},
        {"start": 1.0, "end": 1.5, "text": "world", "speaker": "SPEAKER_01"},
    ]
    assert result["diarization_json"] == {
        "provider": "pyannote",
        "model": "test-dia",
        "turns": [
            {"start": 0.0, "end": 0.75, "speaker": "SPEAKER_00"},
            {"start": 0.75, "end": 2.0, "speaker": "SPEAKER_01"},
        ],
    }


def test_run_model_task_rejects_paths_outside_storage_root(tmp_path):
    from model_sidecar.inference import run_model_task

    with pytest.raises(ValueError, match="outside storage root"):
        run_model_task(model_task("../outside.wav"), storage_root=tmp_path)


def test_run_model_task_surfaces_provider_failures_as_retryable_error(tmp_path):
    from model_sidecar import inference

    audio = tmp_path / "normalized" / "job-1.wav"
    audio.parent.mkdir()
    audio.write_bytes(b"RIFF")

    def failing_transcribe(_path: Path, _task):
        raise RuntimeError("model unavailable")

    result = inference.run_model_task(
        model_task(),
        storage_root=tmp_path,
        transcribe=failing_transcribe,
        diarize=lambda _path, _task: [],
    )

    assert result == {
        "type": "model.result",
        "status": "retryable_error",
        "error": {
            "code": "MODEL_PROVIDER_FAILED",
            "message": "model unavailable",
            "transient": True,
            "resume_stage": "transcribing",
        },
        "warnings": [],
    }
