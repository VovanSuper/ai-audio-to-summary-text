# Architecture

## System Overview

AudioScratch2 is built as a small set of containers split by responsibility, not by language. The production MVP is a corporate multi-user service for 10-20 portal users with 2-3 concurrent CPU-only ML jobs. **TypeScript owns the API, orchestration, application PostgreSQL writes, Redis bus orchestration, media handling, alignment, and summarization; Python is reduced to the ASR + diarization inference core** (pyannote is torch/Python-only and faster-whisper has no production Node binding). Authentication comes from external Keycloak at `https://auth.corp.site`; durable job state and results live in PostgreSQL; local or object storage is used only for audio working files and model caches.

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

**Legend** — `*.tasks` arrows dispatch work to a sidecar; `*.results` arrows return data to the orchestrator. Only `worker-ts` writes PostgreSQL; `media-ts` and `model-py` are DB-free (they exchange data over streams and the shared volume). Dashed = auth / event wakeups.

Centered on the orchestrator, the message bus topology — consumer groups, paired task/result streams, and dead-letter routing — looks like this:

![AudioScratch2 Redis Streams message bus: api-ts produces audio.jobs; worker-ts orchestrates media-ts and model-py over task/result streams; poison messages park in audio.*.dlq](diagrams/redis-streams-bus.svg)

`worker-ts` is the hub: it consumes `audio.jobs`, dispatches `audio.media.tasks` / `audio.model.tasks`, consumes the matching `*.results` streams, and emits `audio.events.notify`. Every edge is a durable Redis Stream — see [Bus Configuration](#bus-configuration) for how the bus is configured.

Job **state**, **per-service progress**, and **UI notifications** flow end to end as follows — see [Progress Reporting And UI Notifications](#progress-reporting-and-ui-notifications) for the detail:

![Job lifecycle with the owning service and progress percent per status; model-py streaming incremental progress to worker-ts as the sole Postgres writer; and the dashboard polling with the browser open versus the pipeline running on regardless with the browser closed](diagrams/job-progress-flow.svg)

Service responsibilities in detail:

```text
Next.js UI
  - Keycloak login
  - user/admin dashboard (+ admin warnings panel)
  - upload screen
  - job status/detail screen
  - transcript viewer
  - summary viewer

API (Fastify / TypeScript)
  - validates Keycloak bearer tokens
  - validates request envelope
  - streams uploads to storage
  - creates jobs and binds them to authenticated users
  - XADD job to the `audio.jobs` stream
  - exposes user-scoped/admin job lists, status, results, resume, events
  - relays persisted `audio.events` / optional `audio.events.notify` wakeups to dashboards (SSE/WebSocket)
  - never runs heavy ML inline

Orchestrator worker (TypeScript conductor)
  - claims jobs from `audio.jobs`; resumes from DB state
  - routes media work to `audio.media.tasks`, model work to `audio.model.tasks`
  - consumes `audio.media.results` and `audio.model.results`
  - aligns speakers to transcript
  - calls the configured local LLM provider for summary
  - persists outputs; classifies failures; recovers stale jobs

Media/ingest service (TypeScript + FFmpeg)
  - consumes `audio.media.tasks`
  - signature sniff + ffprobe validation against MediaPolicy
  - normalizes audio to mono 16 kHz WAV (MediaExtractor seam; video later)
  - publishes media metadata + normalized_key to `audio.media.results`

Model sidecar (Python)
  - consumes `audio.model.tasks`
  - runs faster-whisper ASR and pyannote diarization (CPU/int8)
  - publishes ASR/diarization outputs to `audio.model.results`
  - does not connect to PostgreSQL or own app job state

PostgreSQL (source of truth)
  - job owner identity, job + file metadata
  - intermediate asr_json / diarization_json, transcript segments, summaries
  - job_events warnings/audit, error + resume records, worker leases

Redis
  - Streams service bus: audio.jobs / audio.media.* / audio.model.* / audio.events (consumer groups, acks,
    XAUTOCLAIM recovery, dead-letter); PostgreSQL remains the source of truth
  - pub/sub audio.events.notify: optional live wakeup only

Storage
  - original uploads
  - normalized WAV files
  - optional JSON artifacts
```

## Production MVP Target

Target workload:

- 10-20 authenticated users in the dashboard.
- 2-3 concurrent CPU-only ML jobs; additional uploads remain queued.
- Normal users see only their own jobs and results.
- `audioscratch-admin` users see all jobs and initiator metadata.

Recommended VM profile when PostgreSQL is external:

- 32-48 vCPU.
- 128-192 GB RAM.
- 500 GB fast SSD/NVMe to start; 1 TB only if retaining audio longer, running local LLM/model experiments, or keeping multiple model cache generations.
- Redis may stay local for MVP; move Redis external when multiple app/worker nodes are introduced.

Smaller viable profile:

- 24-32 vCPU.
- 96-128 GB RAM.
- 300-500 GB SSD.
- Cap workers to 2 and prefer `small`/`medium` ASR CPU/int8.

Local storage is not primarily for results when external PostgreSQL is used. It covers Docker images, model caches, local LLM cache if any, uploaded audio, and normalized WAV files. Normalized mono 16 kHz WAV is about 115 MB per hour, so audio working storage stays modest when file retention is short.

## Container Layout

Docker Compose services (one default stack, no runtime profiles):

- `web`: Next.js app.
- `api-ts`: Fastify / TypeScript API.
- `worker-ts`: TypeScript orchestrator (conductor + alignment + summarization).
- `media-ts`: TypeScript + FFmpeg media/ingest service.
- `model-py`: Python ASR + diarization model sidecar.
- `postgres`: PostgreSQL database.
- `redis`: Redis Streams bus + pub/sub.
- `ollama`: optional container if not using host Ollama (`ollama` profile).
- `minio`: optional object storage for production-like local testing.

For local development, a host local LLM server can be used through `host.docker.internal`. For the production MVP, prefer a headless Ollama/OpenAI-compatible endpoint with a small quantized model and explicit request concurrency limits.

The default stack brings everything up:

```powershell
docker compose up --build
```

A `dev-tools` profile optionally exposes pgAdmin (5050) and RedisInsight (5540), both bound to `127.0.0.1` only:

```powershell
docker compose --profile dev-tools up --build
```

The API is exposed on `localhost:8000`. Scale model throughput with `--scale model-py=N` (cap at 2-3 for the CPU MVP).

Redis Streams bridge the services: the API and orchestrator `XADD` to `audio.jobs`, `audio.media.tasks`, and `audio.model.tasks`; media/model sidecars publish to `audio.media.results` and `audio.model.results`; lifecycle warnings go to `audio.events`. Each consumer group reads with `XREADGROUP` and acks with `XACK`. PostgreSQL remains the source of truth - `worker-ts` atomically claims rows and persists task results, while `media-ts` and `model-py` only return bounded results over streams. Crash recovery is two-layered: `XAUTOCLAIM` reclaims un-acked messages from dead consumers, and a DB sweep re-dispatches rows whose `heartbeat_at` is older than `JOB_STALE_AFTER_SECONDS` to the correct stream by status. Messages exceeding the delivery-count cap go to an `audio.*.dlq` stream.

NPM scripts:

```powershell
npm run dev    # full stack, mock providers (.env.example)
npm run prod   # full stack, real providers (.env)
npm run models:model-py  # pre-cache Python ASR/diarization models
```

`dev` uses `.env.example` and mock providers. `prod` uses `.env` with real faster-whisper/pyannote in `services/model-py` and a real summary provider in the orchestrator.

## Auth Boundary

The production MVP uses direct OIDC auth:

- The Next.js app signs users in through Keycloak at `https://auth.corp.site/realms/<realm>`.
- API services validate `Authorization: Bearer <token>` directly against Keycloak issuer/JWKS.
- `/healthz` remains unauthenticated for health checks.
- Every `/v1/*` route is authenticated.
- Admin access is granted by the Keycloak role `audioscratch-admin`.
- Roles should be read from both `realm_access.roles` and `resource_access[client].roles`.

Recommended env names:

```text
AUTH_ENABLED=true
KEYCLOAK_ISSUER_URL=https://auth.corp.site/realms/<realm>
KEYCLOAK_AUDIENCE=<api-client-id>
AUTH_ADMIN_ROLES=audioscratch-admin
AUTH_KEYCLOAK_ISSUER=https://auth.corp.site/realms/<realm>
AUTH_KEYCLOAK_ID=<nextjs-client-id>
AUTH_KEYCLOAK_SECRET=<nextjs-client-secret>
AUTH_SECRET=<strong-session-secret>
```

Future proxy compatibility should be implemented through the same internal principal abstraction:

```text
AUTH_MODE=trusted-proxy
```

In that mode, `angie` / `oauth2-proxy` may pass trusted identity headers such as `X-Forwarded-User`, `X-Forwarded-Email`, and `X-Forwarded-Groups`, but only after the deployment restricts trusted proxy sources. Direct OIDC validation remains the MVP default.

## Job Ownership

Each job row should store the identity observed at upload time:

```text
owner_subject text
owner_issuer text
owner_username text
owner_email text
owner_display_name text
```

Authorization rules:

- Create job: store the current principal on the job row.
- List jobs: normal users get only rows where `owner_subject` matches; admins can request all rows.
- Get status/result/delete: normal users require owner match; admins bypass owner filtering.
- Dashboard list responses include initiator fields only for admins.
- Worker services do not need user tokens; they process by job id and preserve owner metadata already stored in PostgreSQL.

## Dashboard API

The dashboard should use these production API surfaces:

```text
GET /v1/me
GET /v1/audio-jobs?status=&limit=&cursor=&scope=mine|all
GET /v1/audio-jobs/{job_id}
GET /v1/audio-jobs/{job_id}/result
POST /v1/audio-jobs
DELETE /v1/audio-jobs/{job_id}
POST /v1/audio-jobs/{job_id}/resume
GET /v1/events?scope=mine|all&severity=&job_id=&limit=&cursor=
```

`scope=all` is honored only for `audioscratch-admin`. Normal users always receive their own jobs. List items should include status, progress, timestamps, file summary, error summary, and result/status links.

## Storage Architecture

Use external PostgreSQL as the durable store for:

- job rows and owner identity;
- status/progress/error history fields;
- transcript JSON;
- summary JSON;
- intermediate ASR/diarization JSON;
- warning/audit event rows;
- metadata JSON.

Use local SSD/Docker volumes for:

- short-lived uploaded audio;
- normalized WAV working files;
- Docker images and build cache;
- Hugging Face/Torch model caches;
- optional local Ollama model cache.

For "persist all results", do not delete completed job rows after audio retention expires. Cleanup should remove only audio artifacts after the retention window while keeping PostgreSQL result rows. Add S3/MinIO/Supabase Storage later if audio must be retained, workers become multi-node, or the portal needs shared object storage semantics.

## Portal Integration

The production MVP remains a standalone Next.js application. Prepare the dashboard to be mounted under a stable path on `https://portal.corp.site`, such as `/audio` or `/apps/audio`.

- If the portal is Next.js, use Next.js Multi-Zones so AudioScratch2 serves a route subtree under the portal domain.
- If the portal is not Next.js, publish the standalone app behind `angie` and integrate at routing/auth boundaries first.
- Do not migrate to TanStack Start just for microfrontend support. Revisit only if the broader portal standardizes on TanStack.
- Supabase is future scope only; it may be useful later for Storage, realtime dashboard updates, or platform integration, but the MVP should not depend on it.

## Backend Responsibilities

The API service owns:

- authentication and authorization checks
- user/job ownership scoping
- upload size enforcement
- job creation
- dashboard job listing
- job status reads
- result reads
- database migrations
- request logging

The API service must not:

- run FFmpeg conversion synchronously during upload
- run ASR or LLM calls in an HTTP request
- trust client MIME type
- expose raw storage paths

## Service Bus And Handoffs

The pipeline is one `jobs` row driven across services over a Redis Streams bus. The orchestrator is the conductor; media and model sidecars are delegated stage-workers that return results, not durable job-state owners.

1. Orchestrator claims a `queued` job and `XADD`s `{job_id, storage_key, policy}` to `audio.media.tasks`.
2. **Media service** owns `validating`/`normalizing`: validates against `MediaPolicy`, rejects permanently-bad media, otherwise normalizes to WAV, `XACK`s the task after the WAV is written, and publishes media metadata + `normalized_key` to `audio.media.results`.
3. Orchestrator consumes the media result, persists metadata/state, `XADD`s `{job_id, normalized_key}` to `audio.model.tasks`, and sets `transcribing`.
4. **Model sidecar** owns ASR/diarization execution: it heartbeats through result/progress messages, publishes `asr_json` and `diarization_json` to `audio.model.results`, and does not connect to PostgreSQL.
5. Orchestrator consumes model results, persists intermediate JSON, resumes at `aligning`, then runs summary, persists final results, and sets `completed`.

Because every transition is written to PostgreSQL by `worker-ts`, the orchestrator branches on status when it reads a job (`queued` to dispatch media; media result to dispatch model; model result to align and summarize). Streams carry work and results; recovery is a re-dispatch based on DB state and idempotency keys.

## Bus Configuration

Bus settings fall into three tiers with different lifecycles. Keep them separate rather than collapsing addresses, ports, and channel IDs into one env bag — they do not change together.

| Tier | Examples | Where it lives | Per-environment? |
| --- | --- | --- | --- |
| **Contract** | stream names, consumer-group names, `.dlq` suffix, stage→stream routing, envelope schema (`schema_version`, `message_id`, `idempotency_key`) | `packages/shared` constants (`audioStreamNames`, `deadLetterStreamNames`) | No — identical in every deployment |
| **Connection** | `REDIS_URL`, host/port, credentials, TLS | one typed config loader, read from env **once** at boot | Yes |
| **Runtime tuning** | block timeout, batch `COUNT`, `maxDeliveries`, consumer instance id, `JOB_STALE_AFTER_SECONDS` | same config loader | Yes |

Guidelines:

- **Channel IDs are contract, not deployment config.** Do not make stream names env-tunable: divergent names silently split producers from consumers with no error. `QUEUE_NAME` is the lone historical exception and should converge on the canonical `audio.jobs` from `audioStreamNames`.
- **Load and validate connection + tuning settings once.** A single typed loader that fails fast at boot on a missing or malformed `REDIS_URL` is preferable to each service re-reading `process.env` with its own (and currently divergent) defaults.
- **Consumer groups.** `workers` (`worker-ts` on `audio.jobs` and the `*.results` streams), `media` (`media-ts` on `audio.media.tasks`), `models` (`model-py` on `audio.model.tasks`). Each group is bootstrapped idempotently at service startup; multiple instances of a service share a group to spread load.
- **Dead-letter routing.** `RedisStreamsBus.handleMessage` parks a message in `${stream}.dlq` once its delivery count reaches `maxDeliveries` (default 3) and acks the original, so the consumer group's pending list does not grow unbounded. Dead-letter events are persisted as warnings in `job_events`.
- **`audio.events.notify` is the one true pub/sub channel** — a best-effort live wakeup for dashboards. Losing a notify message is harmless because PostgreSQL remains the source of truth and the dashboard can always poll.

## Worker Responsibilities

The orchestrator owns the pipeline state machine; the media and model sidecars own only their bounded stages.

Pipeline states:

- `queued`
- `validating`
- `rejected` — permanent validation failure (bad/unsupported/over-long media)
- `normalizing`
- `transcribing`
- `diarizing`
- `aligning`
- `summarizing`
- `retrying` — transient failure, awaiting an auto-retry with backoff
- `completed`
- `failed` — processing failure after classification/retries
- `failed_resumable` — transient failure past the attempt cap; an admin can resume from `resume_stage`
- `cancelled`

Each state transition should write:

- status
- timestamp
- progress percent where meaningful
- machine-readable error code when failed
- human-readable error message
- `resume_stage` and `attempt_count` for retry/resume bookkeeping

## Progress Reporting And UI Notifications

Each status in the state machine above is owned by exactly one service, and the user sees a monotonically increasing progress percent as the job moves through them:

| Status | Owner | Progress | Notes |
| --- | --- | --- | --- |
| `queued` | api-ts | 0% | created at upload, bound to the owner |
| `validating` → `normalizing` | media-ts | ~5% → ~25% | one coarse `media.result`; `rejected` on permanently bad media |
| `transcribing` | model-py | **45–59%** | long-running ASR; the only band currently codified (`formatAsrProgress`) |
| `diarizing` | model-py | ~60–75% | long-running diarization + speaker segmentation |
| `aligning` → `summarizing` | worker-ts | ~85% → ~92% | word↔speaker alignment, then local-LLM summary |
| `completed` | worker-ts | 100% | final transcript + summary persisted |

### How the long-running stages report progress

The slow stages (`transcribing`, `diarizing`) run in `model-py`, which does **not** connect to PostgreSQL. So instead of writing state directly, it reports **incremental** progress back to the orchestrator rather than only a terminal result:

1. `worker-ts` dispatches `audio.model.tasks` (`model.asr_diarize`).
2. While working, `model-py` emits periodic progress envelopes on `audio.model.results` — `{ stage, percent, completed_seconds }` every few seconds — and finally a `model.result` with `asr_json` + `diarization_json`.
3. `worker-ts` is the **sole PostgreSQL writer**. It maps each progress tick to `setStatus(status, progress_percent, status_message)` and refreshes `heartbeat_at` / `attempt_count`.

The heartbeat does double duty: it refreshes `jobs.heartbeat_at` (DB liveness, which drives the stale-job requeue sweep) **and** keeps the in-flight stream message from being reclaimed by `XAUTOCLAIM` while a legitimately slow stage is still running. `media-ts` is coarser — its stage is short, so it publishes a single `media.result` rather than a progress stream.

> Current state: `model-py` is a stub (`model.ready` + heartbeat only), and `worker-ts` runs the pipeline inline, computing the ASR band via `formatAsrProgress`. The streaming sidecar described here is the target; the orchestrator-as-sole-writer contract already holds.

### What the user sees

The dashboard never talks to Redis or the workers — it reads job state from PostgreSQL through `api-ts` (`GET /v1/audio-jobs/{id}`, `/latest-active`, `/{id}/result`).

- **Browser open.** The client polls `GET /v1/audio-jobs/{id}` (no-store) with exponential backoff — base `1.2s`, doubling to a `8s` cap, plus jitter — for up to 30 minutes. Each poll redraws the live progress bar and status text; on `status=completed` it fetches `/{id}/result` and renders the transcript + structured summary. This gives a near-real-time feel without holding a socket open.
- **Browser closed, refreshed, or navigated away.** Processing is entirely server-side and PostgreSQL is authoritative, so **nothing pauses and nothing is cancelled** — the pipeline runs to completion regardless of any connected client. When the user returns, the dashboard mount calls `GET /v1/audio-jobs/latest-active`; if an in-flight job exists it is restored and polling resumes from current DB state, and any finished jobs appear in the dashboard list with their transcript + summary.

The `audio.events.notify` pub/sub channel is a designed-but-optional live wakeup to push UI refreshes without polling; because PostgreSQL is the source of truth, a dropped wakeup is harmless and the current dashboard relies on polling.

### Event and warning notifications (users vs admins)

Progress (above) answers *"where is my job?"*. A second, distinct plane answers *"what's noteworthy or went wrong?"* — operational events and warnings — and this is where the user/admin distinction lives.

![Event and warning fan-out: worker-ts persists severity-tagged events to job_events and audio.events; api-ts serves them at GET /v1/events with owner-scoped filtering so a normal user sees only their own job events while an admin requesting scope=all also sees other users' and system-wide events](diagrams/event-notifications.svg)

1. **Producers.** `worker-ts` is the sole event writer. It persists severity-tagged (`info` / `warning` / `error`) events for mock-provider-in-prod, provider-unreachable, OOM/resource pressure, each retry, dead-letter, stale requeue, and `failed_resumable`. `media-ts` and `model-py` surface warnings inside their result messages; `worker-ts` writes them to `job_events`.
2. **Persistence.** Each event is a `job_events` row (`severity`, `code`, `message`, `data`, nullable `job_id`) and is mirrored to the durable `audio.events` stream. A **`NULL` `job_id` marks a system-wide warning** (not tied to one user's job). PostgreSQL is authoritative; `audio.events.notify` is only an optional wakeup.
3. **The gate — owner scoping.** `GET /v1/events?scope=mine|all` computes `all = isAdmin && scope === "all"` and joins `job_events → jobs`, filtering on `owner_subject`:
   - **Normal user** → only events for jobs they own. System-wide events (`job_id = NULL`, so no matching `owner_subject`) and other users' events are invisible. Passing `scope=all` without the admin role is silently downgraded — no privilege escalation.
   - **Admin with `scope=all`** → the owner filter is dropped, so the admin warnings panel sees own + other users' + system-wide events. This is the operations view (retries, dead-letters, stale requeues, provider failures, mock-in-prod).
4. **Delivery.** Same poll model as progress — the dashboard re-fetches `/v1/events`; `audio.events.notify` just nudges it to refetch sooner. A user additionally sees their own job's `summary.warnings` rendered inline in the result view.

## Failure Classification, Retries, And Warnings

Errors are classified at each stage:

- **Permanent** (`UNSUPPORTED_MEDIA_TYPE`, `NOT_AUDIO`, `AUDIO_DURATION_TOO_LONG`, malformed media) → `rejected`/`failed` immediately, no retry.
- **Transient** (OOM, CPU/RAM exhaustion, timeout, provider unreachable, model load failure) → auto-retry with exponential backoff up to `MAX_ATTEMPTS` (default 3). Retries reuse already-computed stages — the normalized WAV and `asr_json` if ASR already succeeded — so a diarization OOM does not re-run ASR. Past the cap → `failed_resumable` with `resume_stage`; an admin can re-trigger via `POST /v1/audio-jobs/{id}/resume`.

Operational warnings (mock-provider-in-prod, long retention, provider unreachable, model OOM/resource pressure, each retry, dead-letter, stale requeue, `failed_resumable`) are written to a persisted `job_events` table and `audio.events` stream, with optional live wakeups over `audio.events.notify`. Admins see all events and system-wide warnings; normal users see only events for their own jobs.

## File Validation (`services/media-ts`)

Validation lives entirely in the segregated media/ingest service and happens in layers.

1. HTTP request size limit rejects files over the configured max before disk persistence when possible (API).
2. API stream counting rejects uploads that exceed the max mid-stream (API).
3. File signature detection rejects mismatched or unknown binary content (media).
4. `ffprobe` verifies there is at least one audio stream (media).
5. `ffprobe` extracts duration and rejects anything over the policy maximum (media).
6. `MediaPolicy` codec/container/type allowlist rejects unsupported inputs (media). This is enforced in `validate_probe`, closing the earlier gap where the documented allowlist was not actually applied.
7. Normalization with FFmpeg proves the file can actually be decoded (media).

The limits in steps 1–6 come from a **`MediaPolicy`** abstraction: an env-driven `EnvMediaPolicy` for the MVP (`allowed types`, `max duration`, `max size`), with all call sites depending on the interface so a `DbMediaPolicy` (admin-editable, per-role/per-type limits) can replace it with no change to validation logic.

Recommended `ffprobe` fields:

```text
format.format_name
format.duration
format.size
streams[].codec_type
streams[].codec_name
streams[].duration
streams[].sample_rate
streams[].channels
```

## Audio Normalization (`services/media-ts`)

Normalize every accepted input before ASR:

```text
input media -> ffmpeg -> mono 16 kHz WAV
```

Normalization runs behind a **`MediaExtractor`** seam. The audio implementation wraps the FFmpeg normalize below; the contract also permits video containers and an audio-stream-extraction step (probe video → select audio stream → extract → normalize), so a future `VideoExtractor` slots in without changing the service boundary or the orchestrator. `metadata` carries a `media_kind` (`audio`|`video`) field, audio-only for now.

Use argument-array subprocess calls, not string interpolation.

Conceptual command:

```powershell
ffmpeg -hide_banner -nostdin -y -i input -vn -ac 1 -ar 16000 -f wav output.wav
```

The implementation should also set a timeout based on duration, for example:

```text
timeout_seconds = min(1800, max(120, duration_seconds * 2))
```

## ASR

ASR runs in the Python `services/model-py` sidecar (the only torch/CTranslate2 component). Recommended MVP ASR engine:

- Library: `faster-whisper`
- Runtime: CTranslate2
- First model to benchmark: `openai/whisper-large-v3-turbo` through a faster-whisper compatible CTranslate2 conversion such as `deepdml/faster-whisper-large-v3-turbo-ct2`
- Fallback model: `Systran/faster-whisper-large-v3`
- Low-memory fallback: faster-whisper `medium` or `small`

Suggested worker config for RTX 3060 6 GB:

```text
device = cuda when available, otherwise cpu
compute_type = int8_float16 on CUDA, int8 on CPU
batch_size = 4 initially
beam_size = 5 for quality, 1 or 2 for speed
vad_filter = true
word_timestamps = true when alignment quality is needed
```

If CUDA memory errors occur:

1. reduce batch size to 1
2. switch to `medium`
3. switch compute type to `int8`
4. run diarization on CPU

## Diarization

Diarization also runs in the Python `services/model-py` sidecar. Recommended diarization engine:

- Library: `pyannote.audio`
- Model: `pyannote/speaker-diarization-community-1`

Operational requirements:

- A Hugging Face account is needed.
- The model terms must be accepted.
- `HF_TOKEN` must be available to the worker.
- The token must not be sent to the frontend.

Run diarization after normalization. pyannote can automatically downmix and resample, but using the same normalized WAV keeps the pipeline easier to reason about.

## Speaker Alignment

ASR and diarization produce different segment boundaries. Alignment should be deterministic:

1. Prefer word-level timestamps when available.
2. For each word, find the diarization segment with maximum time overlap.
3. Use a small configurable alignment tolerance around word boundaries to absorb ASR/diarization rounding gaps.
4. Group adjacent words with the same speaker into transcript segments.
5. If real diarization is enabled but produces no turns, fail the job instead of silently returning one `UNKNOWN_SPEAKER` transcript.

Store both:

- raw ASR segments
- speaker-aligned transcript segments

This makes debugging diarization errors possible without rerunning ASR.

## LLM Summarization

Use the configured local LLM provider directly over HTTP.

Production endpoint:

```text
LM Studio:

```text
POST http://host.docker.internal:1234/v1/chat/completions
```

Ollama:

```text
POST http://host.docker.internal:11434/api/chat
```
```

Production model:

```text
lmstudio-community/gemma-2-9b-it
```

(Override with whatever model you have loaded locally — the default is just a sane starting point.)

Why this model:

- It is small enough to fit in a 6-8 GB GPU.
- It is available out of the box from LM Studio's catalog.
- It should produce structured summaries in Russian for the MVP dataset.

Hardware caveat:

- Pick a model that fits the host GPU. A 6 GB card cannot run a 13B+ Q4 model without offload.
- Keep `SUMMARY_PROVIDER=mock` for infrastructure development and CI.

Summary prompt strategy:

1. Summarize the full transcript directly if it fits in practical context and latency is acceptable.
2. If transcript is long, chunk by speaker-aware time ranges and summarize chunks first.
3. Merge chunk summaries into the final structured summary.
4. Ask the model to return strict JSON.
5. Validate JSON against the typed summary schema.
6. Retry once with a repair prompt if JSON is invalid.

Summarization runs in the **orchestrator** (TypeScript HTTP client), not in Python — it is an HTTP call to a local LLM, with no torch dependency.

## Database Model

The MVP uses a single denormalized `jobs` table plus a `job_events` table for warnings/audit. The `transcript_json`, `summary_json`, `asr_json`, `diarization_json`, and `metadata_json` columns are `jsonb` so a future migration can split them into their own tables without breaking the current API contract.

The schema is **owned by TypeScript** and applied by a single migration owner (e.g. a dedicated `migrate` step in `services/api-ts`) using a migration tool - not by every service running `CREATE TABLE` at boot. The Python model sidecar does not connect to PostgreSQL. `packages/db` is the single source of truth.

```text
jobs
  id uuid primary key
  status text not null -- queued, validating, normalizing, transcribing, diarizing, aligning, summarizing, retrying, completed, failed, failed_resumable, cancelled, rejected
  status_message text
  progress_percent integer
  owner_subject text -- Keycloak sub
  owner_issuer text -- https://auth.corp.site/realms/<realm>
  owner_username text
  owner_email text
  owner_display_name text
  original_filename text not null
  content_type_reported text
  content_type_detected text
  media_kind text -- audio | video (audio only for MVP)
  size_bytes bigint not null
  storage_key text not null -- uploads/{id}.bin
  normalized_storage_key text -- normalized/{id}.wav
  duration_seconds double precision
  detected_format text
  audio_codec text
  error_code text -- AUDIO_DECODE_FAILED, ASR_FAILED, DIARIZATION_FAILED, ALIGNMENT_FAILED, SUMMARY_FAILED, INTERNAL_ERROR
  error_message text
  error_transient boolean -- classification driving auto-retry vs terminal
  resume_stage text -- stage to resume from when status = failed_resumable
  asr_json jsonb -- raw ASR output (intermediate, enables resume at aligning)
  diarization_json jsonb -- raw diarization turns (intermediate)
  transcript_json jsonb
  summary_json jsonb
  metadata_json jsonb not null default '{}'::jsonb
  worker_id text
  heartbeat_at timestamptz
  attempt_count integer not null default 0
  last_requeued_at timestamptz
  created_at timestamptz not null default now()
  updated_at timestamptz not null default now()
  completed_at timestamptz

job_events
  id uuid primary key
  job_id uuid null references jobs(id) -- null for system-wide warnings
  severity text not null -- info | warning | error
  code text not null
  message text not null
  data jsonb not null default '{}'::jsonb
  created_at timestamptz not null default now()
```

## Security Boundaries

- Treat uploaded media as hostile input.
- Never use uploaded filenames as filesystem paths.
- Generate storage keys with UUIDs.
- Use subprocess argument arrays for FFmpeg and ffprobe.
- Set process timeouts.
- Keep Hugging Face and local LLM provider settings server-side.
- Do not log full transcripts by default because transcripts may contain personal data.
- Add a retention cleanup job early.
- Rate-limit uploads even for local MVP.

## Observability

Add structured logs with:

- job ID
- pipeline stage
- duration per stage
- model name
- audio duration
- file size
- GPU/CPU selected path
- error code

Metrics to track:

- upload rejection count by reason
- ASR runtime divided by audio duration
- diarization runtime divided by audio duration
- summarization token count and duration
- job success/failure rate
