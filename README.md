# AudioScratch2

AudioScratch2 is a corporate multi-user audio transcription, speaker-diarization, and summarization service. It runs as Docker containers with a Next.js dashboard, a TypeScript (Fastify) API and orchestrator, a segregated TypeScript media/ingest service, external Keycloak authentication, PostgreSQL-backed job/result persistence, a Redis Streams service bus, and a focused Python model sidecar that handles only ASR and diarization. TypeScript owns the API, orchestration, application DB writes, Redis bus orchestration, FFmpeg validation/normalization, alignment, and summarization; Python is reduced to the torch/CTranslate2 inference core and communicates through model task/result streams.

The production MVP target is a corporate VM deployment for **10-20 portal users** and **2-3 concurrent CPU-only ML jobs**. Jobs are queued, owned by the authenticated user, and visible through a dashboard. A normal user sees only their own jobs; users with the Keycloak role `audioscratch-admin` can see all jobs and initiator metadata.

Future portal integration should mount the dashboard under `https://portal.corp.site`, for example at `/audio` or `/apps/audio`. Keep the app as standalone Next.js for the production MVP; if the portal is also Next.js, integrate later with Next.js Multi-Zones. If the portal is not Next.js, expose the app through `angie` first and add a trusted-proxy auth adapter only after the direct OIDC path is stable.

## Features

- **Audio upload** up to 50 MiB, through the Next.js web UI or directly via the HTTP API.
- **Authenticated dashboard** backed by Keycloak at `https://auth.corp.site`, with user-scoped job lists and admin all-job visibility.
- **Format support** for MP3, WAV, FLAC, M4A/AAC, OGG/Opus, and WebM audio.
- **Defensive validation** in a segregated media/ingest service: file-signature sniffing plus `ffprobe` reject files that are not real audio, use an unsupported codec/container, are corrupted, have no audio stream, or exceed configured limits — all before any model runs. Type/codec/duration/size limits live behind a `MediaPolicy` (env-driven now, DB-editable later).
- **Normalization** of every accepted input to mono 16 kHz WAV with FFmpeg, behind a `MediaExtractor` seam that admits video-to-audio extraction later.
- **Transcription** with faster-whisper (CTranslate2) on CPU/int8 in the Python model sidecar (CUDA auto-selected when a GPU is present for development).
- **Speaker diarization** with pyannote, aligned word-by-word to the ASR output (alignment runs in the TypeScript orchestrator) to produce per-speaker transcript segments (`Speaker 1`, `Speaker 2`, …).
- **Structured summarization** into JSON — title, short summary, key points, decisions, action items, open questions, per-speaker notes, and warnings — via a local LLM (LM Studio or Ollama) called from the TypeScript orchestrator, with JSON-schema enforcement and repair-on-retry.
- **Job lifecycle** with live progress: `queued → validating → normalizing → transcribing → diarizing → aligning → summarizing → completed`, plus `retrying`, `rejected`, `failed`, `failed_resumable`, and `cancelled` states.
- **Robust bus + resumable failures**: a Redis Streams service bus (`audio.jobs`, `audio.media.tasks`, `audio.media.results`, `audio.model.tasks`, `audio.model.results`, `audio.events`) with consumer groups, acks, `XAUTOCLAIM` crash recovery, and dead-letter streams. Transient resource failures (OOM/timeout) auto-retry with backoff and reuse already-computed stages, then park as `failed_resumable` for an admin to re-trigger.
- **Crash recovery and persistence**: PostgreSQL is the source of truth for jobs, ownership, status, transcript JSON, summary JSON, intermediate ASR/diarization JSON, metadata, warnings, and worker leases. Services claim jobs atomically, refresh a heartbeat while processing, and the pipeline resumes from DB state.
- **Admin warnings**: operational events (mock-in-prod, provider unreachable, OOM/retries, dead-letters, stale requeues) are persisted to `job_events` and surfaced to admins, with optional live wakeups over `audio.events.notify` pub/sub.
- **Single control plane + Python inference**: one TypeScript API + orchestrator + media service share one PostgreSQL schema, one Redis Streams bus contract, and one set of DTOs; the Python model sidecar consumes `audio.model.tasks` and publishes `audio.model.results` for ASR/diarization only.
- **Results UI**: progress view, speaker-labelled transcript, structured summary, and copy/download.

## Selected Models

| Stage | Provider | Production model |
| --- | --- | --- |
| ASR | faster-whisper (CTranslate2) | `Systran/faster-whisper-large-v3` (turbo CT2 / `medium` / `small` are drop-in fallbacks) |
| Diarization | pyannote.audio | `pyannote/speaker-diarization-community-1` |
| Summarization | LM Studio (OpenAI-compatible) | `google/gemma-4-e4b` (or Ollama `qwen3.5:4b`) |

Models are selected entirely through environment variables, so swapping ASR size or summary provider needs no code change.

## Architecture At A Glance

```mermaid
flowchart TB
    WEB["Next.js dashboard"]
    KC["Keycloak OIDC"]
    API["api-ts · Fastify"]
    BUS{{"Redis Streams bus"}}
    WK["worker-ts orchestrator<br/>route · align · summarize<br/>sole PostgreSQL writer"]
    MED["media-ts<br/>validate · normalize<br/>no DB"]
    MODEL["model-py<br/>faster-whisper · pyannote<br/>no DB"]
    PG[("PostgreSQL<br/>source of truth")]
    VOL[("Shared storage<br/>uploads + WAV")]
    LLM["Ollama / OpenAI-compatible"]

    WEB -->|Bearer /v1| API
    WEB -.->|OIDC login| KC
    API -.->|validate JWKS| KC
    API -->|XADD audio.jobs| BUS

    BUS -->|audio.jobs| WK
    WK -->|XADD audio.media.tasks| BUS
    BUS -->|audio.media.tasks| MED
    MED -->|audio.media.results| BUS
    BUS -->|audio.media.results| WK

    WK -->|XADD audio.model.tasks| BUS
    BUS -->|audio.model.tasks| MODEL
    MODEL -->|audio.model.results| BUS
    BUS -->|audio.model.results| WK

    WK <-->|pipeline writes| PG
    WK -->|summarize HTTP| LLM
    WK -->|XADD audio.events| BUS
    API -.->|audio.events.notify SSE| WEB

    MED <-->|media in / WAV out| VOL
    MODEL -->|read WAV| VOL

    classDef writer fill:#dbeafe,stroke:#3b7ddd,color:#11181c;
    classDef nodb fill:#f4f4f5,stroke:#a1a1aa,color:#11181c;
    class WK writer;
    class MED,MODEL nodb;
```

`*.tasks` arrows dispatch work to a sidecar; `*.results` arrows return data to the orchestrator. Only `worker-ts` writes PostgreSQL; `media-ts` and `model-py` are DB-free. Dashed = auth / event wakeups.

The message bus itself — consumer groups, result streams, and dead-letter routing — in more detail:

![AudioScratch2 Redis Streams message bus: api-ts produces audio.jobs; worker-ts orchestrates media-ts and model-py over task/result streams; poison messages park in audio.*.dlq](docs/diagrams/redis-streams-bus.svg)

Every solid/dashed edge above is a durable Redis **Stream**, not fire-and-forget pub/sub: producers `XADD`, each consumer group reads with `XREADGROUP` and acks with `XACK`, and messages past the delivery-count cap park in `audio.*.dlq`. The lone exception is `audio.events.notify`, which is genuine pub/sub used only for live dashboard wakeups. Stream names are centralized in `packages/shared` (`audioStreamNames`); connection and tuning settings are described in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#bus-configuration).

How job **state**, **per-service progress**, and **UI notifications** flow end to end:

![Job lifecycle, per-service progress reporting, and UI notifications: the state machine with the owning service and progress percent per status; model-py streaming incremental progress to worker-ts (the sole Postgres writer); and the dashboard polling with the browser open versus the pipeline running on regardless with the browser closed](docs/diagrams/job-progress-flow.svg)

- **State ownership.** `api-ts` opens a job at `queued`; `media-ts` drives `validating`/`normalizing`; `model-py` does the long-running `transcribing`/`diarizing` (ASR + speaker segmentation); `worker-ts` finishes with `aligning`/`summarizing`/`completed` and owns all the failure/branch states.
- **Progress reporting.** The slow stages live in `model-py`, so it reports **incremental** progress to `worker-ts` (stage, percent, completed-seconds) rather than only a final result. `worker-ts` is the **sole Postgres writer** — it turns each tick into `status` / `progress_percent` / `status_message` and refreshes `heartbeat_at` (which both proves liveness and keeps the in-flight stream message from being `XAUTOCLAIM`-reclaimed). *(Today `model-py` is a stub and `worker-ts` computes the ASR `45–59%` band inline via `formatAsrProgress`; the streaming sidecar is the target.)*
- **UI notifications.** The dashboard reads state from Postgres through `api-ts`. **Browser open:** it polls `GET /v1/audio-jobs/{id}` with exponential backoff (`1.2s → 8s` + jitter, up to 30 min) and redraws the progress bar each poll. **Browser closed / refreshed:** the pipeline keeps running server-side (Postgres is authoritative — nothing pauses or cancels); on return the client calls `GET /v1/audio-jobs/latest-active`, restores the in-flight job, and resumes polling, while finished jobs show in the dashboard list with transcript + summary.

Operational **events and warnings** ride a separate, owner-scoped plane that decides what users vs admins see:

![Event and warning fan-out: worker-ts persists severity-tagged events to job_events; GET /v1/events filters by owner so a normal user sees only their own job events while an admin requesting scope=all also sees other users' and system-wide events](docs/diagrams/event-notifications.svg)

`worker-ts` persists severity-tagged events (mock-in-prod, provider-unreachable, OOM/retry, dead-letter, stale-requeue, `failed_resumable`) to `job_events`. `GET /v1/events` computes `all = isAdmin && scope === "all"`: a **normal user** sees only events for jobs they own (system-wide events have `job_id = NULL` and stay hidden; `scope=all` without the admin role is silently downgraded), while an **admin with `scope=all`** also sees other users' and system-wide warnings in the admin panel. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#progress-reporting-and-ui-notifications) for detail.

Text breakdown:

```text
browser
  |
  v
nextjs dashboard
  |---- keycloak          # OIDC login at https://auth.corp.site
  |
  v
api  (Fastify / TypeScript)
  |---- external postgres # jobs, owners, statuses, transcripts, summaries, job_events
  |---- redis streams     # audio.jobs / audio.media.* / audio.model.* / audio.events
  |---- redis pubsub      # audio.events.notify (optional dashboard wakeup)
  |---- upload storage    # local volume or object storage for temporary audio
  |
  v  (XADD audio.jobs)
orchestrator worker  (TypeScript conductor)
  |---- routes work to media/model task streams, persists result streams, resumes from DB state
  |---- alignment               # words -> speakers (TypeScript)
  |---- lmstudio / ollama       # structured summary (TypeScript HTTP)
  |
  |--> media/ingest service  (TypeScript + FFmpeg)
  |      |---- ffmpeg / ffprobe    # validation + normalization (MediaPolicy / MediaExtractor)
  |
  |--> model sidecar  (Python, 2-3 CPU jobs max for prod MVP)
         |---- faster-whisper      # ASR
         |---- pyannote            # diarization
```

See [PLAN.md](PLAN.md) for the presentation schema (architecture, modules, and per-module models with diagrams).

## Stack

- Frontend: Next.js App Router, TypeScript, React, Tailwind/Radix UI components.
- API + orchestration: Fastify API plus a Node.js 24 orchestrator worker — owns the user-facing service, the job state machine, alignment, and summarization.
- Media/ingest: TypeScript service wrapping FFmpeg/ffprobe — validation, `MediaPolicy`, normalization to mono 16 kHz WAV, `MediaExtractor` seam for future video.
- Model inference: Python sidecar - faster-whisper ASR and pyannote diarization only (the torch/CTranslate2 core).
- Database: PostgreSQL 18.
- Bus: Redis Streams (`audio.jobs`, `audio.media.tasks`, `audio.media.results`, `audio.model.tasks`, `audio.model.results`, `audio.events`) with consumer groups, acks, `XAUTOCLAIM` recovery, and dead-letter streams; Redis pub/sub `audio.events.notify` only for live dashboard wakeups.
- Auth: Keycloak OIDC at `https://auth.corp.site`. The Next.js app signs users in; the API validates bearer tokens directly. A future `angie` / `oauth2-proxy` mode should map trusted proxy headers into the same internal principal model.
- Storage: external PostgreSQL for durable results; local Docker volume for temporary uploads, normalized WAV files, Docker/model caches; S3/MinIO/Supabase Storage can be added later for multi-node workers or longer audio retention.
- ASR: `faster-whisper` (CTranslate2) in `services/model-py`.
- Diarization: `pyannote.audio` in `services/model-py`.
- Local LLM: LM Studio `/v1/chat/completions` or Ollama `/api/chat`, selectable via `SUMMARY_PROVIDER`, called from the orchestrator.

## Production MVP Environment

Recommended CPU-only VM for 2-3 concurrent ML jobs:

- CPU: 32-48 vCPU.
- RAM: 128-192 GB.
- Local storage: start with 500 GB fast SSD/NVMe when PostgreSQL is external and audio files are short-lived; use 1 TB only for longer audio retention, local LLM/model experiments, or multiple worker caches.
- Database: external PostgreSQL preferred for durable jobs, ownership, transcripts, summaries, and metadata.
- Queue: Redis may stay local for MVP; move external when multiple app/worker nodes are introduced.
- Model sidecar count: cap Python model sidecars to 2-3 until benchmarks prove headroom.

Smaller viable profile:

- CPU: 24-32 vCPU.
- RAM: 96-128 GB.
- Local storage: 300-500 GB SSD.
- Worker count: cap to 2.
- Models: prefer `small` or `medium` faster-whisper CPU/int8 first.

Local storage split:

- Docker images/build layers: 30-80 GB.
- Hugging Face/Torch caches: 30-100 GB.
- Local LLM cache, if using Ollama on the same VM: 10-50+ GB.
- Audio working storage: usually modest with a short retention window. Uploads are capped at 50 MiB; normalized mono 16 kHz WAV is about 115 MB/hour, or about 230 MB for the 2-hour maximum.

Recommended CPU-only worker settings:

```env
ASR_PROVIDER=faster-whisper
ASR_MODEL=Systran/faster-whisper-medium
ASR_DEVICE=cpu
ASR_COMPUTE_TYPE=int8
ASR_CPU_THREADS=8
ASR_BEAM_SIZE=1

DIARIZATION_PROVIDER=pyannote
DIARIZATION_DEVICE=cpu

SUMMARY_PROVIDER=ollama
OLLAMA_MODEL=qwen3.5:4b
```

## Validated Local Development Environment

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
npm run dev   # API + orchestrator + media + model sidecar (mock providers)
```

Open `http://localhost:3000`; the UI calls the API on `http://localhost:8000`. The dev script uses `.env.example`, which keeps ASR, diarization, and summary providers on mock mode so containers start without any model downloads.

To also bring up the database/bus admin tools (pgAdmin on `http://127.0.0.1:5050`, RedisInsight on `http://127.0.0.1:5540`):

```powershell
docker compose --profile dev-tools up
```

### Production with real local models

```powershell
npm run prod   # API + orchestrator + media + Python model sidecar, real providers
```

The production script uses `.env`. Copy `.env.example` to `.env`, set a non-default `POSTGRES_PASSWORD` when using local PostgreSQL, or set `DATABASE_URL` for external PostgreSQL. Switch the providers to real values before running production:

- set `ASR_PROVIDER=faster-whisper` (consumed by `services/model-py`).
- set `DIARIZATION_PROVIDER=pyannote` (consumed by `services/model-py`); provide an `HF_TOKEN` with the pyannote model terms accepted. For token-free smoke tests, temporarily keep `DIARIZATION_PROVIDER=mock`.
- set `SUMMARY_PROVIDER=lmstudio`, `ollama`, or another OpenAI-compatible provider and configure the matching base URL/model (consumed by the orchestrator).
- start the LM Studio server on port `1234` with a model you have loaded (default in `.env.example` is `lmstudio-community/gemma-2-9b-it`); for Docker access use `lms server start --port 1234 --bind 0.0.0.0`.
- for host Ollama, set the user environment variable `OLLAMA_HOST=0.0.0.0:11434` and restart Ollama so Docker can reach it.
- keep enough free disk for the faster-whisper, pyannote, and PyTorch model caches.
- configure Keycloak/OIDC values for the authenticated dashboard and APIs:
  - `AUTH_ENABLED=true`
  - `KEYCLOAK_ISSUER_URL=https://auth.corp.site/realms/<realm>`
  - `KEYCLOAK_AUDIENCE=<api-client-id>`
  - `AUTH_ADMIN_ROLES=audioscratch-admin`
  - `AUTH_KEYCLOAK_ISSUER=https://auth.corp.site/realms/<realm>`
  - `AUTH_KEYCLOAK_ID=<nextjs-client-id>`
  - `AUTH_KEYCLOAK_SECRET=<nextjs-client-secret>`
  - `AUTH_SECRET=<strong-session-secret>`

### Portal Integration Direction

For the production MVP, deploy AudioScratch2 as its own Next.js app. Prepare it for a stable portal mount path such as `/audio` or `/apps/audio`.

- If `https://portal.corp.site` is Next.js, use Next.js Multi-Zones later so this app can serve its own route subtree under the portal domain.
- If the portal is not Next.js, expose this app behind `angie` first. Add `oauth2-proxy` or trusted headers later only through an explicit `AUTH_MODE=trusted-proxy` adapter.
- Do not migrate to TanStack Start only for microfrontend support. Revisit TanStack only if the broader portal standardizes on it.
- Supabase is future scope for storage/realtime/dashboard features; the production MVP should not depend on Supabase.

Pre-cache the configured Python ASR/diarization models without starting the full stack:

```powershell
npm run models:model-py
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
