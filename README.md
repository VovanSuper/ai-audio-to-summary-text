# AudioScratch2

AudioScratch2 is a planned local-first audio transcription and summarization application. It will run as Docker containers with a Next.js UI, a Python API, and a Python worker pipeline for validation, transcription, speaker diarization, and local LLM summarization.

## What It Will Do

- Accept audio uploads up to 50 MiB.
- Support common audio formats: MP3, WAV, FLAC, M4A/AAC, OGG/Opus, and WebM audio.
- Reject files that are not real audio, exceed 2 hours, are corrupted, or contain no valid audio stream.
- Normalize audio with FFmpeg.
- Transcribe speech with faster-whisper.
- Assign speaker labels with pyannote diarization where possible.
- Summarize transcript content with Ollama and a local LLM.
- Show job progress, transcript, speaker turns, and final summary in a Next.js UI.

## Current Workspace Status

This workspace currently contains planning documentation only. No runtime application has been scaffolded yet.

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
- Ollama model installed: `qwen3.5:35b-a3b`, 36B MoE, Q4_K_M, 262144 context length, 23 GB on disk

PowerShell script execution currently blocks `npm.ps1`. Use `npm.cmd` in PowerShell, or run npm from `cmd.exe`, until execution policy is intentionally changed.

## Recommended Stack

- Frontend: Next.js App Router, TypeScript, React, Tailwind CSS or CSS modules.
- Backend API: FastAPI, Pydantic, SQLAlchemy, Alembic.
- Worker: Python worker using RQ plus Redis for MVP.
- Database: PostgreSQL.
- Storage: Docker volume for MVP; MinIO later if object storage semantics are needed.
- Audio validation: file signature sniffing plus FFmpeg `ffprobe`.
- Audio conversion: FFmpeg.
- ASR: faster-whisper with CTranslate2 Whisper models.
- Speaker diarization: pyannote.audio with `pyannote/speaker-diarization-3.1`.
- Local LLM: Ollama `/api/chat`, starting with installed `qwen3.5:35b-a3b`.

## Documentation Map

- [project.md](project.md): product brief and core requirements.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): service architecture, data flow, containers, storage, and security boundaries.
- [docs/API.md](docs/API.md): planned HTTP API, request/response schemas, job states, and error model.
- [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md): feature-by-feature implementation plan using GitHub flow.
- [docs/LOCAL_TOOLING.md](docs/LOCAL_TOOLING.md): local machine inventory and recommended model/tool settings.
- [docs/DECISIONS.md](docs/DECISIONS.md): initial architecture decisions and tradeoffs.
- [docs/REFERENCES.md](docs/REFERENCES.md): external implementation references.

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
  |---- ollama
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

## First Build Step

The first implementation branch should create the repository scaffold:

- `apps/web` for the Next.js UI
- `services/api` for FastAPI
- `services/worker` for the processing worker
- `packages/shared` if TypeScript API types are shared later
- `infra/docker` or root-level Docker Compose files
- `docs` for design, API, operations, and troubleshooting

