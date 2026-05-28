import asyncio

import pytest

from worker.pipeline import (
    assign_speakers_to_words,
    detect_audio_signature,
    extract_diarization_turns,
    format_asr_progress,
    group_words_by_speaker,
    mock_summary,
    normalize_summary,
    openai_compatible_summary,
    ORDERED_PIPELINE_STAGES,
    parse_json_object,
    resolve_diarization_kwargs,
    resolve_asr_runtime_options,
    transcribe_audio,
    run_with_stage_heartbeat,
)


def test_detect_audio_signature_accepts_modern_audio_headers():
    assert detect_audio_signature(b"ID3\x04\x00\x00\x00") == "mp3"
    assert detect_audio_signature(b"RIFF\x00\x00\x00\x00WAVEfmt ") == "wav"
    assert detect_audio_signature(b"fLaC\x00\x00\x00") == "flac"
    assert detect_audio_signature(b"OggS\x00\x02") == "ogg"
    assert detect_audio_signature(b"\x1a\x45\xdf\xa3\x9f\x42\x86") == "webm"
    assert detect_audio_signature(b"\x00\x00\x00\x18ftypM4A ") == "m4a"


def test_detect_audio_signature_rejects_plain_text_disguised_as_audio():
    assert detect_audio_signature(b"not actually an mp3") is None


def test_group_words_by_speaker_merges_adjacent_words():
    words = [
        {"start": 0.0, "end": 0.5, "word": "Привет", "speaker": "SPEAKER_00"},
        {"start": 0.5, "end": 1.0, "word": "мир", "speaker": "SPEAKER_00"},
        {"start": 1.1, "end": 1.6, "word": "Ответ", "speaker": "SPEAKER_01"},
    ]

    segments = group_words_by_speaker(words)

    assert segments == [
        {
            "speaker": "Speaker 1",
            "start_seconds": 0.0,
            "end_seconds": 1.0,
            "text": "Привет мир",
        },
        {
            "speaker": "Speaker 2",
            "start_seconds": 1.1,
            "end_seconds": 1.6,
            "text": "Ответ",
        },
    ]


def test_mock_summary_uses_russian_transcript_and_speaker_notes():
    transcript = [
        {
            "speaker": "Speaker 1",
            "start_seconds": 0.0,
            "end_seconds": 2.0,
            "text": "Мы обсудили план запуска сервиса.",
        }
    ]

    summary = mock_summary(transcript)

    assert summary["title"] == "Краткое резюме аудиозаписи"
    assert "Мы обсудили план запуска сервиса" in summary["short_summary"]
    assert summary["speaker_notes"][0]["speaker"] == "Speaker 1"


def test_ollama_json_helpers_strip_fences_and_normalize_contract():
    parsed = parse_json_object("""```json
{"title":"T","short_summary":"S","speaker_notes":"single note","action_items":["follow up"]}
```""")
    summary = normalize_summary(
        parsed,
        [{"speaker": "Speaker 1", "start_seconds": 0, "end_seconds": 1, "text": "hello"}],
    )

    assert summary["speaker_notes"] == [{"speaker": "Speaker 1", "note": "single note"}]
    assert summary["action_items"] == [{"owner": None, "action": "follow up", "due_date": None}]
    assert summary["key_points"] == []


def test_summary_json_parser_repairs_truncated_object_string():
    parsed = parse_json_object(
        '{"title":"T","short_summary":"This response stopped in the middle of a string'
    )

    assert parsed["title"] == "T"
    assert parsed["short_summary"] == "This response stopped in the middle of a string"
    assert "Summary JSON response was truncated and repaired." in parsed["warnings"]


def test_summary_json_parser_repairs_unescaped_quotes_inside_strings():
    parsed = parse_json_object(
        """
{
  "title": "T",
  "short_summary": "S",
  "key_points": [
    "**Учет запасов:** В настоящее время учет ведется по принципу "ручного труда", где данные вводятся вручную.",
    "**Проблемы интеграции:** Данные часто "перебиваются" или копируются вручную."
  ],
  "speaker_notes": "Выявлена тенденция к критике текущих "костыльных" решений в IT.",
  "warnings": []
}
"""
    )

    assert parsed["key_points"][0].endswith('"ручного труда", где данные вводятся вручную.')
    assert parsed["key_points"][1].endswith('"перебиваются" или копируются вручную.')
    assert parsed["speaker_notes"].endswith('текущих "костыльных" решений в IT.')
    assert "Summary JSON response contained unescaped quotes and was repaired." in parsed["warnings"]


@pytest.mark.asyncio
async def test_openai_compatible_summary_uses_lm_studio_chat_completions(monkeypatch):
    calls = {}

    class FakeResponse:
        status_code = 200

        def json(self):
            return {"choices": [{"message": {"content": '{"title":"T","short_summary":"S","speaker_notes":[]}'}}]}

    class FakeClient:
        def __init__(self, timeout):
            calls["timeout"] = timeout

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, traceback):
            return False

        async def post(self, url, json):
            calls["url"] = url
            calls["json"] = json
            return FakeResponse()

    monkeypatch.setenv("LLM_BASE_URL", "http://host.docker.internal:1234")
    monkeypatch.setenv("LLM_MODEL", "google/gemma-4-e4b")
    monkeypatch.setenv("LMSTUDIO_BASE_URL", "http://lmstudio:1234")
    monkeypatch.setenv("LMSTUDIO_MODEL", "lmstudio-model")
    monkeypatch.setenv("SUMMARY_PROVIDER", "lmstudio")
    monkeypatch.setattr("worker.pipeline.httpx.AsyncClient", FakeClient)

    summary = await openai_compatible_summary(
        [{"speaker": "Speaker 1", "start_seconds": 0, "end_seconds": 1, "text": "hello"}]
    )

    assert calls["url"] == "http://lmstudio:1234/v1/chat/completions"
    assert calls["json"]["model"] == "lmstudio-model"
    assert calls["json"]["max_tokens"] == 2000
    response_format = calls["json"]["response_format"]
    assert response_format["type"] == "json_schema"
    assert response_format["json_schema"]["name"] == "audio_summary"
    assert response_format["json_schema"]["schema"]["properties"]["key_points"]["maxItems"] == 8
    assert summary["title"] == "T"


@pytest.mark.asyncio
async def test_openai_compatible_summary_retries_once_after_invalid_json(monkeypatch):
    calls = []

    class FakeResponse:
        status_code = 200

        def __init__(self, content):
            self._content = content

        def json(self):
            return {"choices": [{"message": {"content": self._content}}]}

    class FakeClient:
        def __init__(self, timeout):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, traceback):
            return False

        async def post(self, url, json):
            calls.append(json)
            if len(calls) == 1:
                return FakeResponse("not json")
            return FakeResponse('{"title":"T","short_summary":"S","speaker_notes":[]}')

    monkeypatch.setenv("SUMMARY_PROVIDER", "lmstudio")
    monkeypatch.setattr("worker.pipeline.httpx.AsyncClient", FakeClient)

    summary = await openai_compatible_summary(
        [{"speaker": "Speaker 1", "start_seconds": 0, "end_seconds": 1, "text": "hello"}]
    )

    assert len(calls) == 2
    assert "Previous summary response was invalid JSON" in calls[1]["messages"][0]["content"]
    assert summary["title"] == "T"


def test_ordered_pipeline_stages_exposes_ui_visible_worker_progress():
    assert ORDERED_PIPELINE_STAGES == [
        "validating",
        "normalizing",
        "transcribing",
        "diarizing",
        "aligning",
        "summarizing",
    ]


def test_assign_speakers_to_words_uses_maximum_overlap():
    words = [
        {"start": 0.0, "end": 1.0, "word": "first"},
        {"start": 1.0, "end": 2.0, "word": "second"},
        {"start": 2.0, "end": 3.0, "word": "third"},
    ]
    turns = [
        {"start": 0.0, "end": 1.4, "speaker": "SPEAKER_00"},
        {"start": 1.4, "end": 3.0, "speaker": "SPEAKER_01"},
    ]

    assigned = assign_speakers_to_words(words, turns)

    assert [word["speaker"] for word in assigned] == ["SPEAKER_00", "SPEAKER_01", "SPEAKER_01"]


def test_assign_speakers_to_words_marks_unknown_without_overlap():
    words = [{"start": 10.0, "end": 11.0, "word": "outside"}]

    assigned = assign_speakers_to_words(words, [{"start": 0.0, "end": 1.0, "speaker": "SPEAKER_00"}])

    assert assigned[0]["speaker"] == "UNKNOWN_SPEAKER"


def test_assign_speakers_to_words_uses_tolerance_for_small_boundary_gaps(monkeypatch):
    monkeypatch.setenv("DIARIZATION_ALIGNMENT_TOLERANCE_SECONDS", "0.35")
    words = [{"start": 1.05, "end": 1.2, "word": "near"}]
    turns = [{"start": 0.0, "end": 1.0, "speaker": "SPEAKER_00"}]

    assigned = assign_speakers_to_words(words, turns)

    assert assigned[0]["speaker"] == "SPEAKER_00"


def test_resolve_diarization_kwargs_supports_min_max_speaker_hints(monkeypatch):
    monkeypatch.delenv("DIARIZATION_SPEAKER_COUNT", raising=False)
    monkeypatch.setenv("DIARIZATION_MIN_SPEAKERS", "2")
    monkeypatch.setenv("DIARIZATION_MAX_SPEAKERS", "6")

    assert resolve_diarization_kwargs() == {"min_speakers": 2, "max_speakers": 6}


def test_resolve_diarization_kwargs_prefers_exact_speaker_count(monkeypatch):
    monkeypatch.setenv("DIARIZATION_SPEAKER_COUNT", "3")
    monkeypatch.setenv("DIARIZATION_MIN_SPEAKERS", "2")
    monkeypatch.setenv("DIARIZATION_MAX_SPEAKERS", "6")

    assert resolve_diarization_kwargs() == {"num_speakers": 3}


def test_extract_diarization_turns_supports_pyannote_v4_output():
    class Turn:
        start = 1.25
        end = 2.5

    class Annotation:
        def itertracks(self, yield_label=False):
            assert yield_label is True
            yield Turn(), None, "SPEAKER_01"

    class DiarizeOutput:
        exclusive_speaker_diarization = Annotation()
        speaker_diarization = Annotation()

    assert extract_diarization_turns(DiarizeOutput()) == [
        {"start": 1.25, "end": 2.5, "speaker": "SPEAKER_01"}
    ]


def test_resolve_asr_runtime_options_uses_quantized_cpu_defaults(monkeypatch):
    monkeypatch.setenv("ASR_DEVICE", "auto")
    monkeypatch.setenv("ASR_COMPUTE_TYPE", "default")
    monkeypatch.setenv("ASR_CPU_THREADS", "3")

    options = resolve_asr_runtime_options(cuda_available=lambda: False, cpu_count=lambda: 12)

    assert options == {"device": "cpu", "compute_type": "int8", "cpu_threads": 3, "local_files_only": True}


def test_format_asr_progress_reports_elapsed_time_without_completed_audio():
    message, percent = format_asr_progress(0.0, 5298.0, elapsed_seconds=120.0)

    assert message == "Transcribing audio (2.0 min elapsed, 0.0 / 88.3 min recognized)"
    assert percent == 45


@pytest.mark.asyncio
async def test_transcribe_audio_uses_faster_whisper_provider(monkeypatch, tmp_path):
    calls = {}

    async def fake_faster_whisper(path, on_progress=None):
        calls["path"] = path
        return [{"start": 0.0, "end": 1.0, "text": "real", "words": [{"start": 0.0, "end": 1.0, "word": "real"}]}]

    monkeypatch.setenv("ASR_PROVIDER", "faster-whisper")
    monkeypatch.setattr("worker.pipeline.faster_whisper_transcribe", fake_faster_whisper)

    audio_path = tmp_path / "audio.wav"
    audio_path.write_bytes(b"RIFFxxxxWAVE")

    segments = await transcribe_audio(audio_path)

    assert calls["path"] == audio_path
    assert segments[0]["text"] == "real"


@pytest.mark.asyncio
async def test_run_with_stage_heartbeat_reports_progress_while_task_runs():
    updates = []

    async def slow_task():
        await asyncio.sleep(0.03)
        return "done"

    async def report(elapsed_seconds):
        updates.append(elapsed_seconds)

    result = await run_with_stage_heartbeat(slow_task(), report, interval_seconds=0.01)

    assert result == "done"
    assert updates
