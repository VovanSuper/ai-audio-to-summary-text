# AudioScratch2 Project Brief

## Purpose

Build a corporate multi-user audio processing service with a Next.js dashboard. An authenticated user uploads an audio file, the system verifies that it is valid audio, checks size and duration limits, transcribes the speech, separates speaker turns where possible, produces a concise LLM-generated summary, and persists the job status, transcript, summary, metadata, and owner identity.

The first production-quality target is a Docker Compose deployment on a CPU-only corporate VM with external PostgreSQL, Keycloak authentication at `https://auth.menfin.ru`, and 2-3 concurrent ML jobs for 10-20 portal users. Jobs are queued when the worker pool is saturated. A normal user can see only their own jobs; a user with the `audioscratch-admin` role can see all jobs and initiator metadata.

## Primary Recommendation

Use a deterministic TypeScript control-plane pipeline, not an agent framework, for the MVP.

- UI: Next.js App Router, TypeScript, React, authenticated dashboard, upload flow, job list, job detail, result viewer, and an admin warnings panel fed by persisted `audio.events` plus optional live `audio.events.notify` wakeups.
- Auth: Keycloak OIDC. The Next.js app handles login; the API validates bearer tokens directly. Use `https://auth.menfin.ru/realms/<realm>` until the exact realm is known.
- API: `services/api-ts`, a TypeScript Fastify service for uploads, job creation, owner-scoped job listing, job status, result retrieval, cancellation, admin all-job views, admin resume, and the events feed. Never runs ML.
- Orchestrator: `services/worker-ts`, a TypeScript conductor that owns the job state machine, routes media and model work onto the bus, consumes result streams, resumes from DB state, runs alignment and summarization, and is the only service that persists pipeline outputs to PostgreSQL.
- Media/ingest: `services/media-ts`, a TypeScript + FFmpeg service for validation and normalization, behind a `MediaPolicy` (allowed types/codecs/duration/size; env now, DB-editable later) and a `MediaExtractor` seam (audio now, video later).
- Model inference: `services/model-py`, a Python sidecar for ASR (`faster-whisper`) and diarization (`pyannote`) only - the irreducible torch/CTranslate2 core. It consumes model tasks and publishes model results; it does not own PostgreSQL job state.
- Bus: Redis Streams with consumer groups (`audio.jobs`, `audio.media.tasks`, `audio.media.results`, `audio.model.tasks`, `audio.model.results`, `audio.events`): durable, acked delivery, `XAUTOCLAIM` crash recovery, and dead-letter streams. Pub/sub `audio.events.notify` is optional live dashboard wakeup only. No RQ/Celery.
- Storage: external PostgreSQL for durable results and ownership; local SSD/Docker volumes for temporary uploads, normalized WAV files, Docker layers, and model caches. Add S3/MinIO/Supabase Storage later if workers become multi-node or audio retention grows.
- Database: PostgreSQL for jobs, owner identity, metadata, intermediate ASR/diarization JSON, transcript segments, summaries, `job_events`/audit data, and failure/resume states. TypeScript owns the schema and migrations through `packages/db`.
- ASR: `faster-whisper` with a CTranslate2 Whisper model. For CPU-only production, start with `small` or `medium` using `int8`; benchmark larger models only after throughput and RAM headroom are known.
- Diarization: `pyannote/speaker-diarization-community-1` with a Hugging Face token and accepted model terms.
- LLM summary: local or sidecar Ollama/OpenAI-compatible endpoint with a small quantized model such as `qwen3.5:4b` by default, called from the orchestrator. Keep LLM concurrency capped separately from upload/dashboard concurrency.

## Preferred Path Notes

- Prefer **task/result Redis Streams** over generic requeue messages. `media-ts` and `model-py` return results to `audio.media.results` and `audio.model.results`; `worker-ts` persists them. This keeps PostgreSQL writes, retries, ownership checks, and resumability in one TypeScript control plane.
- Prefer **`services/model-py` sidecar** over a Python worker that owns DB state. Python remains necessary for Torch/CTranslate2, but it should not own application lifecycle, auth, schema, or result persistence.
- Prefer **`services/media-ts` as a separate service** over keeping FFmpeg inside the orchestrator. Uploaded media is hostile input, and a small media service gives validation policy one home while making future audio/video permissions a policy change.
- Prefer **direct OIDC in the API for MVP** and add trusted-proxy mode later. This keeps user/job ownership enforceable before portal embedding under `https://portal.menfin.ru`.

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

Direct TypeScript orchestration with typed contracts, explicit state transitions, and a Redis Streams bus is easier to debug and secure. The Python model sidecar may use Pydantic internally for ASR/diarization payload validation, but TypeScript owns the public service contracts and persisted job state.

Use LangGraph only if the product later needs durable human-in-the-loop stages, resumable graph execution, multi-step review flows, or branching workflows where later steps depend on model-scored decisions. LangGraph is useful infrastructure for long-running stateful workflows, but it is not required to call an LLM or run this pipeline.

## Non-Goals For MVP

- No real-time streaming transcription.
- No live meeting bot.
- No speaker identity recognition across different uploads.
- No cloud-only dependency for core transcription or summarization.
- No user billing, organization management, or public multi-tenant SaaS features.
- No direct browser-to-worker processing.
- No Supabase dependency in the production MVP. Supabase functionality can be considered later for storage, realtime status fanout, or portal integration if it becomes a corporate platform standard.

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
- Max concurrent CPU ML jobs globally: 2-3 for the production MVP. Additional uploads remain queued.
- Max concurrent jobs per user/session: configurable, recommended default `1` running job per user and a small queued-job limit to prevent a single user from filling the queue.
- Max retained uploaded file age: configurable, recommended default 24 hours after terminal state when DB results persist externally.
- Max retained normalized intermediate file age: configurable, recommended default 24 hours.

## Roles And Access

- All `/v1/*` routes require a valid bearer token from Keycloak except `/healthz`.
- Normal users can create jobs and read/cancel/delete only their own jobs.
- `audioscratch-admin` users can list and inspect all jobs, including initiator subject, username, email, and display name.
- Job rows should store Keycloak subject, issuer, username, email, and display name so result ownership survives token/session expiration.
- A future `AUTH_MODE=trusted-proxy` can map `angie` / `oauth2-proxy` headers into the same internal principal model, but direct OIDC validation is the MVP default.

## Portal Future

The production MVP remains a standalone Next.js app. Prepare it for a stable mount path under `https://portal.menfin.ru`, preferably `/audio` or `/apps/audio`.

- If the portal is Next.js, use Next.js Multi-Zones later so this app owns a route subtree under the shared domain.
- If the portal is not Next.js, put the app behind `angie` and integrate at the routing/auth boundary first.
- Do not migrate to TanStack Start just for microfrontends; revisit only if the broader portal standardizes on TanStack.

## Processing Flow

Each step notes the owning service: **API** (Fastify), **orchestrator** (TS conductor), **media** (TS + FFmpeg), **model** (Python).

1. (API) Browser uploads audio to the API.
2. (API) API streams file to durable local/object storage while enforcing the 50 MiB limit.
3. (API) API creates a `jobs` row with status `queued` and `XADD`s it to `audio.jobs`.
4. (orchestrator) Claims the job and `XADD`s a validation/extraction task to `audio.media.tasks`.
5. (media) Runs signature + `ffprobe` validation against `MediaPolicy` (duration, streams, format, codec, size); rejects permanently-bad media.
6. (media) Normalizes audio to mono 16 kHz WAV and publishes media metadata + `normalized_key` to `audio.media.results`.
7. (orchestrator) Consumes the media result, persists metadata, `XADD`s to `audio.model.tasks`, and sets `transcribing`.
8. (model) Runs faster-whisper transcription with timestamps and publishes ASR output to `audio.model.results`.
9. (model) Runs pyannote speaker diarization and publishes diarization output to `audio.model.results`.
10. (orchestrator) Consumes model results, persists `asr_json` + `diarization_json`, and sets `aligning`.
11. (orchestrator) Aligns diarization intervals to ASR words, stores transcript segments with speaker labels such as `SPEAKER_00`.
12. (orchestrator) Chunks transcript if needed and asks the configured LLM to summarize.
13. (orchestrator) Stores final summary, transcript, diagnostics, and status `completed`. Transient model failures auto-retry and reuse computed stages; past the cap the job becomes `failed_resumable` for an admin to resume.
14. (UI) Polls job status and can receive optional live `audio.events.notify` wakeups, displaying transcript plus summary.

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
2. Docker Compose with API, worker, media, model sidecar, Redis, external-Postgres-ready config, storage volume, and Next.js UI.
3. Keycloak OIDC login, API bearer-token validation, and `audioscratch-admin` role detection.
4. Job ownership columns, owner-scoped status/result/delete APIs, and admin all-job access.
5. Dashboard job list with status, progress, initiator visibility for admins, warnings/events, and links to results.
6. Upload validation API and tests.
7. Redis Streams bus contracts with task/result streams, ack/reclaim, dead-letter, and event persistence.
8. Media service validation, policy enforcement, FFmpeg normalization, and metadata extraction.
9. Python model sidecar for faster-whisper transcription over `audio.model.tasks`/`audio.model.results`.
10. Python model sidecar diarization and TypeScript speaker alignment.
11. Ollama/OpenAI-compatible summary generation in the TypeScript orchestrator.
12. Result viewer UI.
13. Hardening: audio artifact cleanup without deleting DB results, retry policy, logging, metrics, and security review.

## Source Notes

Relevant implementation references are collected in [docs/REFERENCES.md](docs/REFERENCES.md).
