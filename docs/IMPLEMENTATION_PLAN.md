# AudioScratch2 Implementation Plan

> For agentic workers: implement one feature branch at a time. Use GitHub flow, keep `main` deployable, write tests with each feature, and update docs when behavior changes.

## Goal

Build a Dockerized local-first audio upload, transcription, diarization, and summarization application with a Next.js UI and two compatible runtime paths: Python and TypeScript.

## Feature Branches

### 1. `codex/dockerized-audio-mvp`

Create the project structure.

Files to create:

```text
apps/web
services/api-py
services/worker-py
services/api-ts
services/worker-ts
packages/shared
infra
docs
docker-compose.yml
.env.example
.gitignore
```

Acceptance criteria:

- `docker compose config` succeeds.
- README explains how to start local development.
- Python API, TypeScript API, worker, and web containers can start with minimal health endpoints.

### 2. `feature/backend-core`

Create FastAPI backend skeleton.

Scope:

- app startup
- health endpoint
- Pydantic settings
- structured logging
- database connection
- Alembic migrations
- initial tables for jobs, files, transcript segments, summaries

Acceptance criteria:

- `GET /healthz` returns healthy.
- Migration creates schema from empty database.
- Backend tests run in CI.

### 3. `feature/upload-validation`

Implement upload endpoint and media validation.

Scope:

- multipart upload endpoint
- 50 MiB stream limit
- content sniffing
- `ffprobe` metadata extraction
- supported format allowlist
- 2 hour duration limit
- storage of original file by UUID key
- job row creation

Acceptance criteria:

- valid MP3/WAV/FLAC/M4A/OGG/WebM fixtures are accepted
- non-audio file renamed as `.mp3` is rejected
- file over 50 MiB is rejected
- file over 2 hours is rejected
- no uploaded filename is used as a filesystem path

### 4. `feature/job-queue`

Add Redis queue and worker lifecycle.

Scope:

- enqueue job after upload
- worker fetches job
- status transitions
- progress updates
- retry policy for transient failures
- cancellation hook

Acceptance criteria:

- uploaded job moves from `queued` to worker-owned states
- failed worker writes `failed` with error code
- API can read current status

### 5. `feature/audio-normalization`

Normalize accepted audio.

Scope:

- FFmpeg conversion to mono 16 kHz WAV
- normalized artifact storage
- timeout handling
- decode failure handling
- checksums for original and normalized files

Acceptance criteria:

- valid supported inputs produce normalized WAV
- corrupted supported container returns `AUDIO_DECODE_FAILED`
- FFmpeg process timeout marks job failed cleanly

### 6. `feature/asr`

Add faster-whisper transcription.

Scope:

- model configuration
- CUDA/CPU selection
- low-memory fallback settings
- ASR segment persistence
- ASR diagnostics

Acceptance criteria:

- short fixture audio produces transcript text
- ASR model name and runtime settings are stored
- CUDA OOM can be recovered by config change without code change

### 7. `feature/diarization`

Add pyannote speaker diarization.

Scope:

- `HF_TOKEN` configuration
- pyannote model loading
- speaker intervals persisted as artifacts or rows
- optional speaker count hint
- graceful failure mode

Acceptance criteria:

- worker refuses diarization with clear config error when `HF_TOKEN` is missing
- diarization output contains speaker IDs and time intervals
- API result can include transcript even if diarization is disabled by config

### 8. `feature/speaker-alignment`

Align diarization output with ASR output.

Scope:

- word timestamp overlap assignment
- segment-level fallback
- `UNKNOWN_SPEAKER` fallback
- speaker label normalization to `Speaker 1`, `Speaker 2`

Acceptance criteria:

- synthetic overlapping fixtures assign expected speakers
- adjacent same-speaker words are grouped
- raw ASR segments remain available for debugging

### 9. `feature/ollama-summary`

Add local LLM summarization.

Scope:

- Ollama client
- prompt versioning
- JSON output schema
- Pydantic validation
- retry once on invalid JSON
- chunk-and-merge summarization for long transcripts

Acceptance criteria:

- summary result matches documented schema
- invalid model response is retried once
- summary stores model name, prompt version, and timing

### 10. `feature/web-upload-status`

Build first useful UI.

Scope:

- upload form
- client-side size hint
- job creation
- status polling
- progress display
- error display

Acceptance criteria:

- user can upload an audio file from browser
- UI shows queued/running/completed/failed states
- error messages are readable and match API errors

### 11. `feature/web-results`

Build result viewer.

Scope:

- summary view
- transcript view
- speaker filter
- timestamp display
- copy/download transcript JSON
- copy/download summary Markdown

Acceptance criteria:

- completed job renders summary and speaker transcript
- long transcripts remain usable
- controls do not require reprocessing the audio

### 12. `feature/ops-hardening`

Add operational safety.

Scope:

- retention cleanup
- log redaction for transcript text
- rate limits
- CI pipeline
- Docker image build checks
- troubleshooting guide

Acceptance criteria:

- cleanup removes expired artifacts
- CI verifies backend, frontend, docs, and Docker config
- docs explain common failures: missing FFmpeg, missing HF token, CUDA OOM, Ollama unavailable

## Testing Strategy

Backend:

- unit tests for validation and path safety
- integration tests for upload endpoint
- worker tests with small fixture audio
- mocked Ollama tests for summary schema validation
- optional GPU smoke tests outside default CI

Frontend:

- component tests for upload and status states
- Playwright test for upload-to-result happy path using mocked API

Infrastructure:

- `docker compose config`
- container health checks
- migration up/down tests

## CI Checks

Minimum GitHub Actions checks:

```text
backend lint
backend tests
frontend lint
frontend typecheck
frontend tests
docker compose config
docs link/check formatting
```

GPU model execution should not be required in default CI. Add a separate local smoke-test script for GPU machines.

## Current Runtime Commands

Mock development:

```powershell
npm run dev:py
npm run dev:ts
```

Real local model execution:

```powershell
npm run prod:py
npm run prod:ts
```

The production TypeScript command runs the TypeScript API with the Python ML worker. This keeps faster-whisper and pyannote in their supported Python ecosystem while still allowing the TypeScript API path to be exercised against real model outputs.
