# AudioScratch2

AudioScratch2 is a planned local-first audio transcription and summarization application. It will run as Docker containers with a Next.js UI, a Python API, and a Python worker pipeline for validation, transcription, speaker diarization, and local LLM summarization.

## What It Will Do

- Accept audio uploads up to 50 MiB.
- Support common audio formats: MP3, WAV, FLAC, M4A/AAC, OGG/Opus, and WebM audio.
- Reject files that are not real audio, exceed 2 hours, are corrupted, or contain no valid audio stream.
- Normalize audio with FFmpeg.
- Transcribe speech with faster-whisper.
- Assign speaker labels with pyannote diarization where possible.
- Summarize transcript content with Ollama or an OpenAI-compatible local server such as LM Studio.
- Show job progress, transcript, speaker turns, and final summary in a Next.js UI.

## Current Workspace Status

This workspace contains a Dockerized MVP scaffold with a Next.js UI, Python and TypeScript APIs, Python and TypeScript workers, PostgreSQL, Redis, and shared API contracts.

Local inspection on this machine found:

- OS target: Windows 11 Pro
- CPU target: Intel Core i9-12900H
- RAM target: 32 GB DDR5
- GPU target: NVIDIA RTX 3060 Laptop GPU, 6144 MiB VRAM, driver `595.79`
- Docker: `Docker version 29.4.0`
- Docker Compose: `v5.1.1`
- Node: `v25.9.0`
- npm: `11.12.1` through `npm.cmd`
- Python: `3.14.4`
- FFmpeg: `N-123978-g3b19a61837-20260416`
- Git: `2.54.0.windows.1`
- Ollama model installed for production default: `qwen3.5:4b`, Q4_K_M, fits the RTX 3060 6 GB VRAM split better than the larger local Qwen models.

PowerShell script execution currently blocks `npm.ps1`. Use `npm.cmd` in PowerShell, or run npm from `cmd.exe`, until execution policy is intentionally changed.

## Recommended Stack

- Frontend: Next.js App Router, TypeScript, React, CSS modules/plain CSS.
- Python runtime: FastAPI API plus Python worker for the strongest current faster-whisper and pyannote path.
- TypeScript runtime: Fastify API plus Node.js 24 worker for the all-TypeScript orchestration path.
- Database: PostgreSQL.
- Queue: Redis list `audio-jobs`, shared by both runtimes.
- Job recovery: PostgreSQL is the source of truth; Redis only delivers job IDs. Workers claim queued jobs atomically, refresh `heartbeat_at` while processing, and requeue only stale active jobs.
- Storage: Docker volume for MVP; MinIO later if object storage semantics are needed.
- Audio validation: file signature sniffing plus FFmpeg `ffprobe`.
- Audio conversion: FFmpeg.
- ASR: Python `faster-whisper` adapter for real local transcription; TypeScript worker keeps ASR behind a provider adapter.
- Speaker diarization: Python `pyannote.audio` with `pyannote/speaker-diarization-community-1`; TypeScript worker keeps diarization behind a provider adapter.
- Local LLM: LM Studio `/v1/chat/completions` with `google/gemma-4-e4b` in `.env.prod`, or Ollama `/api/chat` when `SUMMARY_PROVIDER=ollama`.

## Documentation Map

- [project.md](project.md): product brief and core requirements.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): service architecture, data flow, containers, storage, and security boundaries.
- [docs/API.md](docs/API.md): planned HTTP API, request/response schemas, job states, and error model.
- [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md): feature-by-feature implementation plan using GitHub flow.
- [docs/LOCAL_TOOLING.md](docs/LOCAL_TOOLING.md): local machine inventory and recommended model/tool settings.
- [docs/DECISIONS.md](docs/DECISIONS.md): initial architecture decisions and tradeoffs.
- [docs/REFERENCES.md](docs/REFERENCES.md): external implementation references.

When using graphify on this repository, scalar package manifest keys such as `name`, `private`, and `workspaces` may appear as weakly-connected nodes. Treat those as manifest structure artifacts, not runtime architecture gaps.

## Expected Runtime Shape

```text
browser
  |
  v
nextjs-ui
  |
  v
api
  |---- postgres
  |---- redis
  |---- upload storage
  |
  v
worker
  |---- ffmpeg / ffprobe
  |---- faster-whisper
  |---- pyannote
  |---- lmstudio / ollama / openai-compatible
```

## GitHub Flow

Work should be done on feature branches:

```powershell
git checkout main
git pull
git checkout -b feature/upload-validation
```

Each pull request should include:

- behavior summary
- tests run
- screenshots for UI changes
- migration notes when database schema changes
- documentation updates when behavior changes

## Running The Current Docker MVP

Mock Python runtime:

```powershell
npm run dev:py
```

Open `http://localhost:3000`. The UI calls the Python API on `http://localhost:8000`.

Mock TypeScript runtime:

```powershell
npm run dev:ts
```

Open `http://localhost:3000`. The active runtime API is exposed on `http://localhost:8000` for both Python and TypeScript profiles.

The dev scripts always use `.env.example`, which keeps ASR, diarization, and summary providers on mock mode so the containers can start without model downloads.

Production Python runtime with real local models:

```powershell
npm run prod:py
```

Production TypeScript API runtime with the real Python ML worker:

```powershell
npm run prod:ts
```

Both production scripts use `.env.prod`. Before running them:

- start LM Studio server on port `1234` with `google/gemma-4-e4b`; for Docker access use `lms server start --port 1234 --bind 0.0.0.0`
- for host Ollama, make it reachable from Docker: set user environment variable `OLLAMA_HOST=0.0.0.0:11434`, then restart Ollama
- `.env.prod` uses `DIARIZATION_PROVIDER=pyannote`; set `HF_TOKEN` in the shell or a local-only env edit after accepting the pyannote model terms. For token-free smoke tests, temporarily set `DIARIZATION_PROVIDER=mock`.
- keep enough free disk space for faster-whisper, pyannote, and PyTorch model caches

Set `SUMMARY_PROVIDER` to choose the summary adapter. Use provider-specific values first: `OLLAMA_BASE_URL`/`OLLAMA_MODEL`, `LMSTUDIO_BASE_URL`/`LMSTUDIO_MODEL`, or `OPENAI_COMPAT_BASE_URL`/`OPENAI_COMPAT_MODEL`. `LLM_BASE_URL` and `LLM_MODEL` are generic fallbacks.

`prod:ts` intentionally runs the TypeScript API with the Python worker because faster-whisper and pyannote are the supported real local ML path. The all-TypeScript worker remains available for mock-mode orchestration through `npm run dev:ts`.
