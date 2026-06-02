# AudioScratch2

AudioScratch2 is a local-first audio transcription, speaker-diarization, and summarization application. It runs as Docker containers with a Next.js UI, a Python or TypeScript API, and a worker pipeline that validates, normalizes, transcribes, diarizes, aligns, and summarizes audio. Audio and transcripts never leave the machine — all heavy inference runs against local models.

## Features

- **Audio upload** up to 50 MiB, through the Next.js web UI or directly via the HTTP API.
- **Format support** for MP3, WAV, FLAC, M4A/AAC, OGG/Opus, and WebM audio.
- **Defensive validation**: file-signature sniffing plus `ffprobe` reject files that are not real audio, use an unsupported codec/container, are corrupted, have no audio stream, or exceed 2 hours — all before any model runs.
- **Normalization** of every accepted input to mono 16 kHz WAV with FFmpeg.
- **Transcription** with faster-whisper (CTranslate2), auto-selecting CUDA on the RTX 3060 and falling back to CPU/int8.
- **Speaker diarization** with pyannote, aligned word-by-word to the ASR output to produce per-speaker transcript segments (`Speaker 1`, `Speaker 2`, …).
- **Structured summarization** into JSON — title, short summary, key points, decisions, action items, open questions, per-speaker notes, and warnings — via a local LLM (LM Studio or Ollama), with JSON-schema enforcement and repair-on-retry.
- **Job lifecycle** with live progress: `queued → validating → normalizing → transcribing → diarizing → aligning → summarizing → completed`, plus `rejected`, `failed`, and `cancelled` terminal states.
- **Crash recovery**: PostgreSQL is the source of truth; workers claim jobs atomically, refresh a heartbeat while processing, and only stale jobs are requeued.
- **Dual runtime**: interchangeable Python (FastAPI + Python worker) and TypeScript (Fastify + Node worker) stacks share one PostgreSQL schema, one Redis queue, and one set of API contracts.
- **Results UI**: progress view, speaker-labelled transcript, structured summary, and copy/download.

## Selected Models

| Stage | Provider | Production model |
| --- | --- | --- |
| ASR | faster-whisper (CTranslate2) | `Systran/faster-whisper-large-v3` (turbo CT2 / `medium` / `small` are drop-in fallbacks) |
| Diarization | pyannote.audio | `pyannote/speaker-diarization-community-1` |
| Summarization | LM Studio (OpenAI-compatible) | `google/gemma-4-e4b` (or Ollama `qwen3.5:4b`) |

Models are selected entirely through environment variables, so swapping ASR size or summary provider needs no code change.

## Architecture At A Glance

```text
browser
  |
  v
nextjs-ui
  |
  v
api  (FastAPI  or  Fastify)
  |---- postgres        # jobs, files, transcript segments, summaries (source of truth)
  |---- redis           # audio-jobs queue (delivery signal only)
  |---- upload storage  # Docker volume
  |
  v  (enqueue job id)
worker  (Python ML path)
  |---- ffmpeg / ffprobe        # validation + normalization
  |---- faster-whisper          # ASR
  |---- pyannote                # diarization + speaker alignment
  |---- lmstudio / ollama       # structured summary
```

See [PLAN.md](PLAN.md) for the presentation schema (architecture, modules, and per-module models with diagrams).

## Stack

- Frontend: Next.js App Router, TypeScript, React, Tailwind/Radix UI components.
- Python runtime: FastAPI API plus Python worker — the supported real ASR/diarization path.
- TypeScript runtime: Fastify API plus Node.js 24 worker for the all-TypeScript orchestration path (mock ML).
- Database: PostgreSQL 18.
- Queue: Redis list `audio-jobs`, shared by both runtimes.
- Storage: Docker volume (MinIO/S3 can be added later for object-storage semantics).
- Audio: FFmpeg `ffprobe` validation and FFmpeg normalization.
- ASR: `faster-whisper` adapter (TypeScript worker keeps ASR behind a provider adapter).
- Diarization: `pyannote.audio` (TypeScript worker keeps diarization behind a provider adapter).
- Local LLM: LM Studio `/v1/chat/completions` or Ollama `/api/chat`, selectable via `SUMMARY_PROVIDER`.

## Validated Local Environment

Inspected on the target workstation:

- OS: Windows 11 Pro
- CPU: Intel Core i9-12900H
- RAM: 32 GB DDR5
- GPU: NVIDIA RTX 3060 Laptop GPU, 6144 MiB VRAM, driver `595.79`
- Docker `29.4.0`, Docker Compose `v5.1.1`
- Node `v25.9.0`, npm `11.12.1` (via `npm.cmd`)
- Python `3.14.4`
- FFmpeg `N-123978-g3b19a61837-20260416`
- Git `2.54.0.windows.1`

PowerShell execution policy currently blocks `npm.ps1`; use `npm.cmd` in PowerShell, or run npm from `cmd.exe`, until the policy is intentionally changed.

When running graphify on this repository, scalar package-manifest keys such as `name`, `private`, and `workspaces` may appear as weakly-connected nodes. Treat those as manifest-structure artifacts, not runtime architecture gaps.

## Documentation Map

- [PLAN.md](PLAN.md): presentation schema — architecture, modules, and selected models with diagrams.
- [project.md](project.md): product brief and core requirements.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): service architecture, data flow, containers, storage, and security boundaries.
- [docs/API.md](docs/API.md): HTTP API, request/response schemas, job states, and error model.
- [docs/LOCAL_TOOLING.md](docs/LOCAL_TOOLING.md): local machine inventory and recommended model/tool settings.
- [docs/DECISIONS.md](docs/DECISIONS.md): architecture decisions and tradeoffs.
- [docs/REFERENCES.md](docs/REFERENCES.md): external implementation references.

## Running

### Mock development (no model downloads)

```powershell
npm run dev:py   # Python API + Python worker
npm run dev:ts   # TypeScript API + TypeScript worker
```

Open `http://localhost:3000`; the UI calls the active API on `http://localhost:8000`. The dev scripts use `.env.example`, which keeps ASR, diarization, and summary providers on mock mode so containers start without any model downloads.

To also bring up the database/queue admin tools (pgAdmin on `http://127.0.0.1:5050`, RedisInsight on `http://127.0.0.1:5540`):

```powershell
docker compose --profile python --profile dev-tools up
```

### Production with real local models

```powershell
npm run prod:py   # Python API + Python ML worker
npm run prod:ts   # TypeScript API + Python ML worker
```

Both production scripts use `.env`. `prod:ts` intentionally runs the TypeScript API against the Python worker, because faster-whisper and pyannote are the supported real local ML path; the all-TypeScript worker stays a mock orchestration path. Copy `.env.example` to `.env`, set a non-default `POSTGRES_PASSWORD`, and switch the worker providers to real values before running production:

- set `ASR_PROVIDER=faster-whisper`.
- set `DIARIZATION_PROVIDER=pyannote`; provide an `HF_TOKEN` with the pyannote model terms accepted. For token-free smoke tests, temporarily keep `DIARIZATION_PROVIDER=mock`.
- set `SUMMARY_PROVIDER=lmstudio`, `ollama`, or another OpenAI-compatible provider and configure the matching base URL/model.
- start the LM Studio server on port `1234` with a model you have loaded (default in `.env.example` is `lmstudio-community/gemma-2-9b-it`); for Docker access use `lms server start --port 1234 --bind 0.0.0.0`.
- for host Ollama, set the user environment variable `OLLAMA_HOST=0.0.0.0:11434` and restart Ollama so Docker can reach it.
- keep enough free disk for the faster-whisper, pyannote, and PyTorch model caches.

Pre-cache the configured Python models without starting the full stack:

```powershell
npm run models:py
```

Set `SUMMARY_PROVIDER` (`lmstudio`, `ollama`, or `openai-compatible`) and the matching `*_BASE_URL`/`*_MODEL` pair to choose the summary adapter; `LLM_BASE_URL`/`LLM_MODEL` are generic fallbacks.

## GitHub Flow

Work on feature branches off `main`:

```powershell
git checkout main
git pull
git checkout -b feature/short-name
```

Each pull request should include a behavior summary, tests run, screenshots for UI changes, migration notes when the schema changes, and documentation updates when behavior changes.
