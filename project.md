# AudioScratch2 Project Brief

## Purpose

Build a local-first audio processing service with a Next.js UI. A user uploads an audio file, the system verifies that it is valid audio, checks size and duration limits, transcribes the speech, separates speaker turns where possible, and produces a concise LLM-generated summary.

The first production-quality target is a Docker Compose application that runs on a Windows 11 Pro workstation with Intel Core i9-12900H, 32 GB DDR5 RAM, and NVIDIA RTX 3060 Laptop GPU with 6 GB VRAM. Local Ollama is available, and the production default is `qwen3.5:4b` because it fits the full local Docker plus ML stack reliably.

## Primary Recommendation

Use a deterministic service pipeline, not an agent framework, for the MVP.

- UI: Next.js App Router, TypeScript, React, server actions or route handlers only for lightweight BFF behavior.
- API: Python FastAPI service for uploads, job creation, job status, and result retrieval.
- Worker: Python worker container for validation, FFmpeg normalization, ASR, diarization, transcript assembly, and summarization.
- Queue: Redis plus RQ or Celery. Prefer RQ for MVP simplicity; move to Celery only if scheduling, retries, or distributed workers become complex.
- Storage: local Docker volume for MVP; MinIO/S3-compatible object storage if multi-user or remote deployment is planned.
- Database: PostgreSQL for jobs, metadata, transcript segments, summaries, audit data, and failure states.
- ASR: `faster-whisper` with a CTranslate2 Whisper model. Start with `large-v3-turbo` for accuracy/speed balance, then benchmark `medium` or `small` if 6 GB VRAM is tight.
- Diarization: `pyannote/speaker-diarization-3.1` with a Hugging Face token and accepted model terms.
- LLM summary: host Ollama `/api/chat` with `qwen3.5:4b` by default. Keep the model configurable so larger Qwen models can be benchmarked later when memory headroom is available.

## Should LangChain Or LangGraph Be Used?

Do not use LangChain for the MVP. The workflow is a fixed, auditable pipeline:

1. receive file
2. verify file
3. normalize audio
4. transcribe
5. diarize
6. align words to speakers
7. summarize
8. persist result

Direct Python code with Pydantic schemas, explicit state transitions, and a queue is easier to debug and secure.

Use LangGraph only if the product later needs durable human-in-the-loop stages, resumable graph execution, multi-step review flows, or branching workflows where later steps depend on model-scored decisions. LangGraph is useful infrastructure for long-running stateful workflows, but it is not required to call an LLM or run this pipeline.

## Non-Goals For MVP

- No real-time streaming transcription.
- No live meeting bot.
- No speaker identity recognition across different uploads.
- No cloud-only dependency for core transcription or summarization.
- No user billing, organization management, or public multi-tenant SaaS features.
- No direct browser-to-worker processing.

## Supported Audio Inputs

Accept these formats at MVP:

- `audio/mpeg`: MP3
- `audio/wav` and `audio/x-wav`: WAV
- `audio/flac`: FLAC
- `audio/mp4` and `audio/x-m4a`: M4A/AAC
- `audio/ogg`: OGG/Opus/Vorbis
- `audio/webm`: WebM audio

Do not trust file extensions or browser-reported MIME type alone. Validate with both:

- magic-byte/file signature detection
- `ffprobe` container and stream inspection

Reject files with no audio stream, unsupported codec/container, multiple suspicious streams, corrupted headers, encrypted content, or media duration over 2 hours.

## Hard Limits

- Max upload size: 50 MiB, enforced at proxy, API request parser, and application validation.
- Max audio duration: 2 hours, enforced after `ffprobe` duration extraction.
- Max concurrent jobs per user/session: configurable, recommended default `1` for local MVP.
- Max retained uploaded file age: configurable, recommended default 7 days.
- Max retained normalized intermediate file age: configurable, recommended default 24 hours.

## Processing Flow

1. Browser uploads audio to the API.
2. API streams file to durable local/object storage while enforcing the 50 MiB limit.
3. API creates a `jobs` row with status `uploaded`.
4. Worker picks job and runs file validation.
5. Worker uses `ffprobe` to verify duration, streams, format, and codec.
6. Worker normalizes audio to mono 16 kHz WAV for ASR and diarization.
7. Worker runs faster-whisper transcription with timestamps.
8. Worker runs pyannote speaker diarization.
9. Worker aligns diarization intervals to ASR segments and words.
10. Worker stores transcript segments with speaker labels such as `SPEAKER_00`.
11. Worker chunks transcript if needed and asks Ollama to summarize.
12. Worker stores final summary, transcript, diagnostics, and status `completed`.
13. UI polls or subscribes to job status and displays transcript plus summary.

## Speaker Roles

The system can label speakers by diarized speaker ID, not by real-world identity. The MVP should call them `Speaker 1`, `Speaker 2`, etc. If the user later provides names, store a per-job speaker alias map:

```json
{
  "SPEAKER_00": "Interviewer",
  "SPEAKER_01": "Candidate"
}
```

The summary prompt should use these aliases when available.

## Summary Output

Produce a structured brief summary, not just a paragraph.

Recommended output:

- `title`: 5 to 12 words
- `short_summary`: 4 to 8 sentences
- `key_points`: 5 to 12 bullets
- `decisions`: bullets, empty if none
- `action_items`: owner, action, due date if mentioned
- `open_questions`: bullets, empty if none
- `speaker_notes`: short per-speaker contribution summary
- `warnings`: transcription uncertainty, diarization uncertainty, unsupported language, truncation, or missing sections

## Quality Targets

- Reject invalid uploads before heavy model work starts.
- Preserve original upload and normalized audio until result is complete.
- Each job has a clear status and error message.
- A failed job can be inspected from logs and database state.
- Summary prompts include transcript metadata, speaker labels, and explicit formatting instructions.
- No shell command should interpolate user input into a raw string command.

## Development Flow

Use GitHub flow.

1. `main` is always deployable.
2. Each feature starts from `main` on a branch named `feature/<short-name>` or `fix/<short-name>`.
3. Each branch includes tests and documentation updates.
4. Pull requests are reviewed before merge.
5. CI must run backend tests, frontend tests, type checks, linting, and Docker build checks.
6. Squash merge feature branches unless a branch intentionally contains meaningful incremental commits.

## Recommended First Milestones

1. Documentation and repository scaffold.
2. Docker Compose with API, worker, Redis, Postgres, storage volume, and Next.js UI.
3. Upload validation API and tests.
4. Background job lifecycle and UI status polling.
5. FFmpeg normalization and metadata extraction.
6. faster-whisper transcription.
7. pyannote diarization and speaker alignment.
8. Ollama summary generation.
9. Result viewer UI.
10. Hardening: cleanup jobs, retry policy, logging, metrics, and security review.

## Source Notes

Relevant implementation references are collected in [docs/REFERENCES.md](docs/REFERENCES.md).
