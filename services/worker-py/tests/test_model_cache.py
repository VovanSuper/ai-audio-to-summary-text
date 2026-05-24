from worker.model_cache import configured_hf_models, ensure_hf_models_cached


def test_configured_hf_models_includes_enabled_asr_and_diarization(monkeypatch):
    monkeypatch.setenv("ASR_PROVIDER", "faster-whisper")
    monkeypatch.setenv("ASR_MODEL", "Systran/faster-whisper-small")
    monkeypatch.setenv("DIARIZATION_PROVIDER", "pyannote")
    monkeypatch.setenv("DIARIZATION_MODEL", "pyannote/speaker-diarization-community-1")

    assert configured_hf_models() == [
        "Systran/faster-whisper-small",
        "pyannote/speaker-diarization-community-1",
    ]


def test_ensure_hf_models_cached_downloads_each_configured_model(monkeypatch):
    calls = []

    def fake_snapshot_download(**kwargs):
        calls.append(kwargs)
        return f"/cache/{kwargs['repo_id'].replace('/', '--')}"

    monkeypatch.setenv("ASR_PROVIDER", "faster-whisper")
    monkeypatch.setenv("ASR_MODEL", "Systran/faster-whisper-small")
    monkeypatch.setenv("DIARIZATION_PROVIDER", "mock")
    monkeypatch.setenv("HF_TOKEN", "token")
    monkeypatch.setenv("HF_DOWNLOAD_WORKERS", "2")

    cached = ensure_hf_models_cached(snapshot_download_fn=fake_snapshot_download)

    assert cached == {"Systran/faster-whisper-small": "/cache/Systran--faster-whisper-small"}
    assert calls == [
        {
            "repo_id": "Systran/faster-whisper-small",
            "token": "token",
            "local_files_only": False,
            "max_workers": 2,
        }
    ]
