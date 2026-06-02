import sys
import types
from unittest.mock import MagicMock

import pytest

from worker import transcription


def _install_fake_faster_whisper(monkeypatch):
    fake_module = types.ModuleType("faster_whisper")

    def fake_factory(*args, **kwargs):
        return MagicMock(name=f"WhisperModel(args={args}, kwargs={kwargs})")

    fake_module.WhisperModel = fake_factory
    monkeypatch.setitem(sys.modules, "faster_whisper", fake_module)


def test_faster_whisper_model_is_singleton_with_same_options(monkeypatch):
    _install_fake_faster_whisper(monkeypatch)
    transcription._reset_faster_whisper_cache()

    opts = {"device": "cpu", "compute_type": "int8", "cpu_threads": 4, "download_root": "/tmp"}
    a = transcription._get_faster_whisper_model("tiny", opts)
    b = transcription._get_faster_whisper_model("tiny", opts)

    assert a is b
    assert len(transcription._faster_whisper_model_cache) == 1


def test_faster_whisper_model_reloads_when_options_change(monkeypatch):
    _install_fake_faster_whisper(monkeypatch)
    transcription._reset_faster_whisper_cache()

    a = transcription._get_faster_whisper_model("tiny", {"device": "cpu", "compute_type": "int8", "cpu_threads": 4})
    b = transcription._get_faster_whisper_model("tiny", {"device": "cpu", "compute_type": "float16", "cpu_threads": 4})

    assert a is not b
    assert len(transcription._faster_whisper_model_cache) == 2


def test_faster_whisper_model_reloads_when_model_changes(monkeypatch):
    _install_fake_faster_whisper(monkeypatch)
    transcription._reset_faster_whisper_cache()

    opts = {"device": "cpu", "compute_type": "int8", "cpu_threads": 4}
    a = transcription._get_faster_whisper_model("tiny", opts)
    b = transcription._get_faster_whisper_model("base", opts)

    assert a is not b
    assert len(transcription._faster_whisper_model_cache) == 2


def test_reset_clears_cache(monkeypatch):
    _install_fake_faster_whisper(monkeypatch)
    transcription._reset_faster_whisper_cache()
    opts = {"device": "cpu", "compute_type": "int8", "cpu_threads": 4}

    transcription._get_faster_whisper_model("tiny", opts)
    assert len(transcription._faster_whisper_model_cache) == 1

    transcription._reset_faster_whisper_cache()
    assert len(transcription._faster_whisper_model_cache) == 0
