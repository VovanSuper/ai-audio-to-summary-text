def test_configured_hf_models_selects_enabled_provider_models(monkeypatch):
    from model_sidecar.model_cache import configured_hf_models

    monkeypatch.setenv("ASR_PROVIDER", "faster-whisper")
    monkeypatch.setenv("ASR_MODEL", "org/asr")
    monkeypatch.setenv("DIARIZATION_PROVIDER", "pyannote")
    monkeypatch.setenv("DIARIZATION_MODEL", "org/diarization")

    assert configured_hf_models() == ["org/asr", "org/diarization"]


def test_ensure_hf_models_cached_downloads_configured_models(monkeypatch):
    from model_sidecar.model_cache import ensure_hf_models_cached

    monkeypatch.setenv("ASR_PROVIDER", "faster-whisper")
    monkeypatch.setenv("ASR_MODEL", "org/asr")
    monkeypatch.setenv("DIARIZATION_PROVIDER", "mock")
    monkeypatch.setenv("HF_TOKEN", "token")
    calls = []

    def fake_snapshot_download(**kwargs):
        calls.append(kwargs)
        return f"/models/{kwargs['repo_id']}"

    assert ensure_hf_models_cached(fake_snapshot_download) == {"org/asr": "/models/org/asr"}
    assert calls == [{
        "repo_id": "org/asr",
        "token": "token",
        "local_files_only": False,
        "max_workers": 4,
    }]


def test_default_cli_runs_model_cache(monkeypatch):
    import model_sidecar.__main__ as cli

    calls = []
    monkeypatch.setattr(cli, "run_model_cache", lambda: calls.append("cache"))
    monkeypatch.setattr(cli, "emit_ready", lambda: calls.append("ready"))

    cli.main([])

    assert calls == ["cache"]
