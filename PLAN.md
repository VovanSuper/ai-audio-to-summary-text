# AudioScratch2 - Project Presentation

**Corporate audio dashboard -> transcript -> speakers -> summary.** Authenticated users upload audio, track queued/active jobs, and open persisted transcripts and summaries. The production MVP runs as a multi-user service with external Keycloak, external PostgreSQL, a Redis Streams service bus, and a CPU model sidecar pool.

---

## 1. Architecture

A small set of single-responsibility Docker containers, split by responsibility rather than by language. **TypeScript owns the control plane**: API, authz, PostgreSQL job state, Redis bus orchestration, FFmpeg media handling, alignment, LLM summarization, retries, warnings, and cleanup. **Python is reduced to the model sidecar** for faster-whisper ASR and pyannote diarization, because pyannote is torch/Python-only and faster-whisper has no production-grade Node binding.

```mermaid
flowchart TD
    P["Portal future: https://portal.corp.site/audio"] --> WEB["Next.js dashboard: login, upload, jobs, results"]
    KC["Keycloak: https://auth.corp.site"] -->|"OIDC login"| WEB
    WEB -->|"Bearer token + REST /v1"| API["api-ts: Fastify / TypeScript"]

    API -->|"validate token/JWKS"| KC
    API -->|"store temporary upload"| VOL[("Local/object storage: uploads + normalized WAV")]
    API -->|"persist owner/status shell row"| PG[("External PostgreSQL: source of truth")]
    API -->|"XADD audio.jobs"| BUS[["Redis Streams bus"]]

    BUS -->|"audio.jobs"| WK["worker-ts orchestrator: claim, route, align, summarize, persist"]
    WK <-->|"state, heartbeat, results, warnings"| PG
    WK -->|"XADD audio.media.tasks"| BUS
    BUS -->|"audio.media.tasks"| MED["media-ts: TypeScript + FFmpeg validate/probe/extract WAV"]
    MED <-->|"read media, write WAV"| VOL
    MED --> FF["FFmpeg / ffprobe"]
    MED -->|"XADD audio.media.results"| BUS

    WK -->|"XADD audio.model.tasks"| BUS
    BUS -->|"audio.model.tasks"| MODEL["model-py: Python ASR + diarization CPU/int8"]
    MODEL <-->|"read normalized WAV"| VOL
    MODEL --> ASR["faster-whisper CPU/int8"]
    MODEL --> DIA["pyannote CPU"]
    MODEL -->|"XADD audio.model.results"| BUS

    WK --> LLM["Ollama / OpenAI-compatible summary model"]
    WK -->|"XADD audio.events"| BUS
    API -.->|"optional Pub/Sub audio.events.notify"| WEB
    WEB -.->|"poll dashboard/status/result"| API
```

**Preferred path.** Use task/result Redis Streams, not direct side-worker database writes. `media-ts` and `model-py` publish results back to streams; `worker-ts` is the only service that persists pipeline outputs to PostgreSQL. This keeps auth-independent workers narrow, makes retry/resume policy consistent, and leaves the dashboard with one durable source of truth.

---

## 2. Processing Pipeline

The pipeline is a deterministic state machine driven by one `jobs` row. Each stage writes status, progress, attempts, warning events, and heartbeat to PostgreSQL through the TypeScript orchestrator. Media and model sidecars do bounded work and return typed results over streams.

```mermaid
flowchart LR
    Q([queued]) --> V["validating: signature + ffprobe + policy"]
    V -->|"bad audio / too long / unsupported"| R([rejected])
    V --> N["normalizing: mono 16 kHz WAV"]
    N --> T["transcribing: faster-whisper"]
    T --> D["diarizing: pyannote"]
    D --> A["aligning: words to speakers"]
    A --> S["summarizing: local LLM to JSON"]
    S --> C([completed])
    T -.->|"transient OOM/timeout"| RT["retrying: backoff, reuse stages"]
    D -.->|"transient OOM/timeout"| RT
    N -.->|"transient ffmpeg timeout"| RT
    RT -.-> T
    RT -.->|"past attempt cap"| FR([failed_resumable])
    A -.-> F([failed])
    S -.-> F
```

Permanent validation failures go to `rejected`. Permanent processing failures go to `failed`. Transient resource failures auto-retry with backoff and reuse already-computed artifacts (`normalized_storage_key`, `asr_json`, `diarization_json`); after the cap they park as `failed_resumable` for an `audioscratch-admin` resume.

---

## 3. Modules

| Module | Stack | Responsibility |
| --- | --- | --- |
| **Web UI** (`apps/web`) | Next.js App Router, React, Tailwind | Keycloak login, user/admin dashboard, upload flow, status polling, warning/events view, transcript and summary viewer. |
| **API** (`services/api-ts`) | Fastify / TypeScript | Validate bearer token, enforce owner/admin scope, stream upload to storage, create job row, `XADD audio.jobs`, expose list/status/result/cancel/resume/events. Never runs ML. |
| **Orchestrator** (`services/worker-ts`) | Node 24 / TypeScript | Claim jobs, dispatch media/model tasks, consume result streams, persist outputs, run alignment + summarization, classify failures, recover stale jobs. |
| **Media/ingest** (`services/media-ts`) | TypeScript + FFmpeg, `ffprobe` | Consume `audio.media.tasks`: signature sniffing, ffprobe, `MediaPolicy`, normalization to mono 16 kHz WAV; publish `audio.media.results`. |
| **Model sidecar** (`services/model-py`) | Python, faster-whisper / pyannote | Consume `audio.model.tasks`: word-timestamped ASR and speaker diarization on CPU/int8; publish `audio.model.results`; no Postgres access. |
| **Shared contracts** (`packages/shared`) | TypeScript types | Job states, error shape, auth/user/job list contracts, media/model task and result schemas, warning/event schemas, transcript/summary/result schemas. |
| **Persistence** (`packages/db`) | External PostgreSQL | Owner-bound jobs, statuses, transcripts, summaries, intermediate JSON, metadata, warnings, attempts, leases, and migration source of truth. |

---

## 4. Redis Streams And Events

Use these canonical stream names:

- `audio.jobs`: accepted jobs and orchestrator wakeups.
- `audio.media.tasks`: validation/probe/extraction tasks for `media-ts`.
- `audio.media.results`: media metadata, normalized WAV key, validation failure, and media warnings.
- `audio.model.tasks`: ASR/diarization tasks for `model-py`.
- `audio.model.results`: ASR/diarization outputs, model metadata, transient/permanent model errors.
- `audio.events`: persisted lifecycle and warning events mirrored to PostgreSQL `job_events`.
- `audio.*.dlq`: dead-letter streams for poison messages.

Every message includes `schema_version`, `message_id`, `correlation_id`, `job_id`, `stage`, `attempt`, `created_at`, and idempotency metadata. Consumers acknowledge only after the durable side effect is complete. `XAUTOCLAIM` reclaims pending messages from dead consumers. Pub/Sub `audio.events.notify` is optional and never the durable source of dashboard truth.

---

## 5. Key Design Choices

- **TypeScript control plane.** Prefer one production API/orchestration/schema owner over dual Python/TypeScript service layers. This is the path to operate and extend.
- **Python only where it is necessary.** Keep Python for Torch/CTranslate2 model execution; do not keep Python FastAPI, Python DB repositories, Python queues, or Python media/alignment/summary duplicates in the production architecture.
- **Dedicated media service.** Uploaded media is hostile input. `media-ts` isolates FFmpeg/ffprobe and centralizes `MediaPolicy`, making future video support a policy/extractor extension rather than an orchestrator rewrite.
- **Redis Streams over plain Pub/Sub.** Streams provide durable, acked, replayable service delivery; Pub/Sub is only a dashboard wakeup hint.
- **PostgreSQL as source of truth.** Streams move work, but PostgreSQL stores ownership, status, attempts, warnings, intermediate outputs, and final results.
- **Portal-ready, standalone first.** Keep the app standalone for the production MVP. Mount later under `https://portal.corp.site` with Next.js Multi-Zones if the portal is Next.js, or `angie` path routing if not.

---

## 6. Target Hardware

Production MVP for 10-20 users and 2-3 concurrent CPU ML jobs:

- Recommended: 32-48 vCPU, 128-192 GB RAM, 500 GB fast SSD/NVMe with external PostgreSQL.
- Smaller viable: 24-32 vCPU, 96-128 GB RAM, 300-500 GB SSD, worker cap of 2.
- Use 1 TB local storage only for longer audio retention, local LLM/model experiments, or multiple cache generations.
- Local workstation GPU setup remains useful for development and benchmarking, but production should be sized for CPU/int8 fallback.
