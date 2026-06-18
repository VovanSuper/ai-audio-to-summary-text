# Architecture Decisions

## ADR-001: Use A Deterministic Pipeline For MVP

Decision: use an explicit TypeScript service pipeline and Redis Streams bus instead of LangChain agents.

Reason:

- The workflow is fixed and auditable.
- Each stage has clear inputs and outputs.
- Errors need deterministic handling.
- Upload validation, media processing, model execution, and summarization should not be delegated to LLM abstractions.

Consequence:

- Slightly more custom orchestration code.
- Easier debugging, testing, and security review.

## ADR-002: Do Not Use LangChain In MVP

Decision: do not add LangChain for initial summarization.

Reason:

- Calling Ollama `/api/chat` directly is simple.
- TypeScript schema validation can validate structured output.
- LangChain would add dependency surface without solving a current problem.

Consequence:

- If multiple LLM providers are added later, implement a small local interface first.
- Reconsider LangChain only if provider abstraction becomes valuable.

## ADR-003: Consider LangGraph Later, Not Now

Decision: keep LangGraph out of the MVP.

Reason:

- The MVP pipeline can be represented as database job states.
- Redis Streams plus PostgreSQL state is enough for resumability and observability.
- LangGraph is better suited when the workflow becomes long-running, stateful, branching, or human-in-the-loop.

Consequence:

- Future migration is possible because stages are already explicit nodes conceptually.

## ADR-004: Use FastAPI For The Service Layer

> **Status: Superseded by ADR-014 and ADR-016.** The service layer is now Fastify/TypeScript; the Python FastAPI API is removed. Python is retained only for ASR/diarization inference (ADR-014).

Decision: implement the backend API in FastAPI.

Reason:

- Strong Python ecosystem fit for FFmpeg wrappers, faster-whisper, pyannote, PyTorch, and Pydantic.
- Async HTTP endpoints are straightforward.
- The worker can share schemas and settings with the API.

Consequence:

- The frontend remains decoupled from Python processing details.

## ADR-005: Use Next.js Only For UI And BFF Behavior

Decision: use Next.js App Router for frontend and lightweight API proxy behavior, not heavy processing.

Reason:

- Upload UX and result browsing fit Next.js well.
- Long-running ML processing does not belong in frontend route handlers.

Consequence:

- Browser calls Next.js or the Fastify API depending on final deployment shape.
- Heavy processing stays in the orchestrator, media service, and model sidecar.

## ADR-006: Use faster-whisper For ASR

Decision: use faster-whisper with CTranslate2 models.

Reason:

- Good local inference performance.
- Practical quantization options for limited VRAM.
- Compatible with Whisper-family multilingual ASR.

Consequence:

- Need model benchmarking on the target RTX 3060.
- Need careful fallback settings for memory pressure.

## ADR-007: Use pyannote For Speaker Diarization

Decision: use pyannote speaker diarization for speaker turns.

Reason:

- It is a strong standard option for diarization.
- It supports speaker count hints and GPU execution.

Consequence:

- Requires Hugging Face token and accepted model terms.
- Speaker labels identify turns, not real-world identities.

## ADR-008: Use Host Ollama First

Decision: call host Ollama from Docker containers first.

Reason:

- Ollama is already installed locally.
- `qwen3.5:4b` loads reliably on the host while Docker, ASR, and diarization services are running.
- Larger local Qwen models can exceed currently available system memory during the full production stack.
- Avoids Docker GPU complexity at the start.

Consequence:

- Local development depends on Ollama running on the host.
- Production deployment can later move Ollama into a service or separate inference host.

## ADR-009: Use Python Worker For Real Production ML In Both Runtime Profiles

> **Status: Superseded by ADR-014 and ADR-015.** There is no longer a dual-runtime profile. The TypeScript orchestrator owns FFmpeg handoff, alignment, summarization, and persistence; the Python worker is reduced to ASR + diarization and consumes `audio.model.tasks`.

Decision: `prod:py` and `prod:ts` both use the Python worker for real faster-whisper, pyannote, FFmpeg, and the selected local LLM provider.

Reason:

- faster-whisper and pyannote are Python-first libraries.
- Keeping production ML in one worker avoids divergent ASR and diarization behavior.
- The TypeScript API can still be exercised with real production outputs by sharing the queue and database contract.

Consequence:

- The TypeScript worker remains a mock/development orchestration path.
- A future all-TypeScript real worker would need a separate supported ASR and diarization backend or a local Python sidecar contract.

## ADR-010: Use External Keycloak Direct OIDC For Production MVP

Decision: use Keycloak at `https://auth.corp.site` as the production identity provider. The Next.js app handles OIDC login and API services validate bearer tokens directly.

Reason:

- Job ownership and admin visibility must be enforced by the API, not only by the UI.
- Direct token validation works before the service is embedded in a broader portal.
- Keycloak roles can grant `audioscratch-admin` access without local role administration.

Consequence:

- `/healthz` stays unauthenticated; `/v1/*` requires a valid token.
- A future `AUTH_MODE=trusted-proxy` can support `angie` / `oauth2-proxy`, but it is not the default production MVP path.

## ADR-011: Use External PostgreSQL As Durable Result Store

Decision: prefer external PostgreSQL for production jobs, owner identity, statuses, transcripts, summaries, metadata, and audit fields.

Reason:

- Results must survive app VM replacement and local audio cleanup.
- Dashboard and admin views need durable queryable state.
- External PostgreSQL simplifies backup, retention, and future portal/Supabase integration.

Consequence:

- Local VM storage is for temporary audio, normalized WAV files, Docker layers, and model caches.
- Retention cleanup should delete audio artifacts without deleting completed DB result rows.

## ADR-012: Keep Next.js Standalone, Prepare For Portal Multi-Zone Integration

Decision: keep AudioScratch2 as a standalone Next.js app for the production MVP and prepare it to mount under `https://portal.corp.site/audio` or `/apps/audio`.

Reason:

- Standalone deployment is simpler while auth, dashboard, and ownership are stabilized.
- If the corporate portal is Next.js, Next.js Multi-Zones are the natural microfrontend route-subtree integration.
- If the portal is not Next.js, `angie` path routing can integrate the app before deeper frontend composition is needed.

Consequence:

- Do not migrate to TanStack Start just for microfrontend support.
- Revisit TanStack only if the broader portal standardizes on it.

## ADR-013: Keep Supabase Future-Only For MVP

Decision: do not add Supabase as a production MVP dependency.

Reason:

- External PostgreSQL already covers durable jobs and results.
- Redis plus polling is enough for the initial dashboard.
- Supabase may be useful later for Storage, realtime status fanout, or portal platform integration, but it is not needed to ship the MVP.

Consequence:

- API and data model should not assume Supabase-specific primitives.
- Object storage should remain abstract enough to support S3/MinIO/Supabase Storage later.

## ADR-014: TypeScript Owns API + Orchestration; Python Reduced To Inference

Decision: split services by responsibility, not by language. TypeScript owns the API, orchestration, application PostgreSQL writes, Redis bus orchestration, FFmpeg media handling, alignment, and summarization. Python is reduced to the ASR + diarization inference core.

Reason:

- pyannote is torch/Python-only and faster-whisper has no production-grade Node binding, so ASR/diarization must stay in Python. Everything else has first-class TypeScript support.
- One orchestration runtime and one schema owner is simpler to operate than a dual Python/TypeScript stack maintained for parity.
- The existing TypeScript worker already implemented media, alignment, summary, DB, and queue; only ASR/diarization were mocked.

Consequence:

- `services/api-py` is removed and the redundant Python duplicates of media/alignment/summary/queue are deleted (ADR-016).
- The Python sidecar (`services/model-py`) carries only torch/CTranslate2 dependencies and does not connect to PostgreSQL.

## ADR-015: Model Steps Dispatched Via Task/Result Streams; Resumable DB-State Handoff

Decision: the orchestrator delegates ASR/diarization to `services/model-py` over `audio.model.tasks` and consumes `audio.model.results`. The job is resumable from DB state; intermediate `asr_json`/`diarization_json` are persisted by `worker-ts` so a resume continues at `aligning`.

Reason:

- Decouples inference scaling (number of `services/model-py` replicas) from orchestration.
- Keeping PostgreSQL the source of truth means recovery is a re-dispatch by status, not bespoke per-service state.

Consequence:

- A resumable, replayable pipeline at the cost of more moving parts than a synchronous HTTP ML service (see ADR-017 for the bus trade-off).

## ADR-016: Drop The Dual API Runtime; Delete Redundant Python

Decision: remove `services/api-py` entirely and delete every Python module now owned by TypeScript (media, alignment, summary, pipeline orchestration, the list-based queue, and the api-py DB/queue layers).

Reason:

- Two contract-aligned APIs doubled maintenance for no production benefit once TypeScript is the chosen runtime.
- Dead duplicate code is a security- and review-surface liability.

Consequence:

- Auth, owner binding, and the admin resume/events endpoints land only in `services/api-ts`.

## ADR-017: Service Bus On Redis Streams + Consumer Groups; Pub/Sub For Live Events

Decision: build the durable job bus on Redis Streams with consumer groups (`audio.jobs`, `audio.media.tasks`, `audio.media.results`, `audio.model.tasks`, `audio.model.results`, `audio.events`): `XADD` dispatch, `XREADGROUP`/`XACK` consume, `XAUTOCLAIM` recovery, and `audio.*.dlq` dead-letter streams past a delivery-count cap. Use raw pub/sub (`audio.events.notify`) only for ephemeral dashboard wakeups. This replaces the list-based `RedisJobQueue` (LPUSH/BRPOP).

Reason:

- Raw pub/sub is fire-and-forget — no persistence, acks, or replay — which conflicts with the robustness, error-handling, and resumability requirements.
- Streams give durable, acked, replayable delivery and consumer-side crash recovery; lists give neither acks nor consumer groups.

Consequence:

- More operational surface (groups, pending-entries list, dead-letter, two recovery layers) in exchange for a robust, decoupled bus.
- A durable copy of every important event is also written to `job_events` (ADR-019) so nothing is lost when no subscriber is attached.

## ADR-018: Failure Classification + Auto-Retry-Then-Resumable

Decision: classify each stage error as transient (OOM, timeout, provider unreachable, model load) vs permanent (bad/unsupported/over-long media). Transient errors auto-retry with backoff up to `MAX_ATTEMPTS`, reusing already-computed stages; past the cap the job becomes `failed_resumable` with a `resume_stage`. An admin can resume via `POST /v1/audio-jobs/{id}/resume`. Permanent errors go straight to `rejected`/`failed`.

Reason:

- CPU-only inference is resource-constrained; transient OOM/timeout should not discard completed work (e.g. a diarization OOM should not re-run ASR).
- Operators need a recovery path for jobs that exhausted automatic retries.

Consequence:

- New job states `retrying` and `failed_resumable`; new columns `error_transient`, `resume_stage`, and persisted intermediate `asr_json`/`diarization_json`.

## ADR-019: Persisted `job_events` Warnings Surface, Admin-Visible

Decision: persist operational warnings/events to a `job_events` table and surface them to admins via `GET /v1/events` (scope/severity), mirror durable events to `audio.events`, and use `audio.events.notify` only as an optional live wakeup. Move the existing log-only warnings (mock-in-prod, long retention, provider preflight, OOM/retries, dead-letters, stale requeues) into it.

Reason:

- Log-only warnings are invisible to operators using the dashboard; multi-user operations need first-class, queryable, role-scoped visibility.

Consequence:

- Admins see all events and system-wide warnings; normal users see only events for their own jobs.

## ADR-020: Segregated Media/Ingest Service With Policy + Extractor Seams

Decision: move all media validation + normalization into a standalone `services/media-ts` (TypeScript + FFmpeg) consuming `audio.media.tasks` and publishing `audio.media.results`, behind a `MediaPolicy` interface (`EnvMediaPolicy` now, DB-editable later) and a `MediaExtractor` seam (audio now, video later).

Reason:

- Untrusted-input handling is the highest-risk surface; isolating it in one minimal-dependency, restart-cheap, independently-scalable service contains that risk and gives media policy a single home.
- The user expects to expand allowed types/durations (and add video) over time without reworking orchestration.

Consequence:

- The codec/container allowlist is enforced inside the policy (closing the earlier gap where it was documented but not applied).
- A future `DbMediaPolicy` (admin-editable, per-role limits) and `VideoExtractor` drop in without changing the service boundary; jobs carry a `media_kind` field.
