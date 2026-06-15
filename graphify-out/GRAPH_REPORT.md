# Graph Report - AudioScratch2  (2026-06-15)

## Corpus Check
- 108 files · ~53,996 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1127 nodes · 1841 edges · 80 communities (63 shown, 17 thin omitted)
- Extraction: 94% EXTRACTED · 6% INFERRED · 0% AMBIGUOUS · INFERRED: 103 edges (avg confidence: 0.76)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `a55f8204`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]
- [[_COMMUNITY_Community 5|Community 5]]
- [[_COMMUNITY_Community 6|Community 6]]
- [[_COMMUNITY_Community 7|Community 7]]
- [[_COMMUNITY_Community 8|Community 8]]
- [[_COMMUNITY_Community 9|Community 9]]
- [[_COMMUNITY_Community 10|Community 10]]
- [[_COMMUNITY_Community 11|Community 11]]
- [[_COMMUNITY_Community 12|Community 12]]
- [[_COMMUNITY_Community 13|Community 13]]
- [[_COMMUNITY_Community 14|Community 14]]
- [[_COMMUNITY_Community 15|Community 15]]
- [[_COMMUNITY_Community 16|Community 16]]
- [[_COMMUNITY_Community 17|Community 17]]
- [[_COMMUNITY_Community 18|Community 18]]
- [[_COMMUNITY_Community 19|Community 19]]
- [[_COMMUNITY_Community 20|Community 20]]
- [[_COMMUNITY_Community 21|Community 21]]
- [[_COMMUNITY_Community 22|Community 22]]
- [[_COMMUNITY_Community 23|Community 23]]
- [[_COMMUNITY_Community 24|Community 24]]
- [[_COMMUNITY_Community 25|Community 25]]
- [[_COMMUNITY_Community 26|Community 26]]
- [[_COMMUNITY_Community 27|Community 27]]
- [[_COMMUNITY_Community 28|Community 28]]
- [[_COMMUNITY_Community 29|Community 29]]
- [[_COMMUNITY_Community 30|Community 30]]
- [[_COMMUNITY_Community 31|Community 31]]
- [[_COMMUNITY_Community 32|Community 32]]
- [[_COMMUNITY_Community 33|Community 33]]
- [[_COMMUNITY_Community 34|Community 34]]
- [[_COMMUNITY_Community 35|Community 35]]
- [[_COMMUNITY_Community 36|Community 36]]
- [[_COMMUNITY_Community 37|Community 37]]
- [[_COMMUNITY_Community 38|Community 38]]
- [[_COMMUNITY_Community 39|Community 39]]
- [[_COMMUNITY_Community 40|Community 40]]
- [[_COMMUNITY_Community 41|Community 41]]
- [[_COMMUNITY_Community 42|Community 42]]
- [[_COMMUNITY_Community 43|Community 43]]
- [[_COMMUNITY_Community 44|Community 44]]
- [[_COMMUNITY_Community 45|Community 45]]
- [[_COMMUNITY_Community 46|Community 46]]
- [[_COMMUNITY_Community 47|Community 47]]
- [[_COMMUNITY_Community 48|Community 48]]
- [[_COMMUNITY_Community 49|Community 49]]
- [[_COMMUNITY_Community 50|Community 50]]
- [[_COMMUNITY_Community 52|Community 52]]
- [[_COMMUNITY_Community 53|Community 53]]
- [[_COMMUNITY_Community 54|Community 54]]
- [[_COMMUNITY_Community 55|Community 55]]
- [[_COMMUNITY_Community 56|Community 56]]
- [[_COMMUNITY_Community 57|Community 57]]
- [[_COMMUNITY_Community 58|Community 58]]
- [[_COMMUNITY_Community 59|Community 59]]
- [[_COMMUNITY_Community 60|Community 60]]
- [[_COMMUNITY_Community 61|Community 61]]
- [[_COMMUNITY_Community 62|Community 62]]
- [[_COMMUNITY_Community 63|Community 63]]
- [[_COMMUNITY_Community 64|Community 64]]
- [[_COMMUNITY_Community 65|Community 65]]
- [[_COMMUNITY_Community 66|Community 66]]
- [[_COMMUNITY_Community 67|Community 67]]
- [[_COMMUNITY_Community 68|Community 68]]
- [[_COMMUNITY_Community 69|Community 69]]
- [[_COMMUNITY_Community 70|Community 70]]
- [[_COMMUNITY_Community 71|Community 71]]
- [[_COMMUNITY_Community 72|Community 72]]
- [[_COMMUNITY_Community 73|Community 73]]
- [[_COMMUNITY_Community 74|Community 74]]

## God Nodes (most connected - your core abstractions)
1. `RedisJobQueue` - 30 edges
2. `Architecture` - 22 edges
3. `process_audio()` - 21 edges
4. `Architecture Decisions` - 21 edges
5. `compilerOptions` - 19 edges
6. `processAudio()` - 19 edges
7. `scripts` - 18 edges
8. `AudioScratch2 Project Brief` - 17 edges
9. `SlidingWindowRateLimiter` - 16 edges
10. `handle_job()` - 16 edges

## Surprising Connections (you probably didn't know these)
- `Redis Streams service bus` --semantically_similar_to--> `LangGraph deferred to future`  [INFERRED] [semantically similar]
  docs/ARCHITECTURE.md → project.md
- `VSCode Python analysis paths (api-py/worker-py)` --references--> `api-py service (legacy python profile)`  [INFERRED]
  .vscode/settings.json → docker-compose.yml
- `graphify PreToolUse grep-guard hook` --semantically_similar_to--> `graphify hook-check (codex)`  [INFERRED] [semantically similar]
  .claude/settings.json → .codex/hooks.json
- `TypeScript control plane` --rationale_for--> `worker-ts (orchestrator)`  [EXTRACTED]
  PLAN.md → docs/ARCHITECTURE.md
- `redis container service` --implements--> `Redis Streams service bus`  [INFERRED]
  docker-compose.yml → docs/ARCHITECTURE.md

## Import Cycles
- 1-file cycle: `services/api-py/app/main.py -> services/api-py/app/main.py`

## Hyperedges (group relationships)
- **Redis Streams task/result pipeline handoff** — docs_architecture_worker_ts, docs_architecture_media_ts, docs_architecture_model_py, docs_architecture_redis_streams_bus [EXTRACTED 0.95]
- **TypeScript control plane + Python inference split** — plan_typescript_control_plane, plan_python_inference_core, docs_decisions_adr_014, docs_decisions_adr_016 [EXTRACTED 0.90]
- **Resumable failure recovery mechanism** — docs_architecture_failure_classification, docs_architecture_auto_retry_resumable, docs_api_resume_endpoint, docs_decisions_adr_018 [EXTRACTED 0.90]
- **Audio processing pipeline state machine** — worker_pipeline_process_audio, worker_media_validate_probe, worker_media_normalize_audio, worker_transcription_faster_whisper_transcribe, worker_diarization_diarize_audio, worker_alignment_group_words_by_speaker, worker_summary_ollama_summary [EXTRACTED 1.00]
- **Job claim, failure, and stale-requeue recovery flow** — worker_main_handle_job, worker_job_repository_claim_queued_job, worker_job_repository_requeue_stale_jobs, worker_job_repository_mark_failed, worker_job_repository_stage_to_error_code [EXTRACTED 1.00]
- **LLM summary JSON parse and repair flow** — worker_summary_parse_json_object, worker_summary_repair_truncated_json_object, worker_summary_repair_unescaped_json_string_quotes, worker_summary_normalize_summary [INFERRED 0.85]
- **worker-ts audio processing pipeline stages** — src_pipeline_processaudio, src_pipeline_media_validateprobe, src_pipeline_media_normalizeaudio, src_pipeline_transcription_mocktranscribe, src_pipeline_alignment_groupwordsbyspeaker, src_pipeline_summary_normalizesummary [EXTRACTED 1.00]
- **worker-ts job claim-process-finalize lifecycle** — src_main_handlejob, src_job_repository_claimqueuedjob, src_pipeline_processaudio, src_job_repository_markcompleted, src_job_repository_markfailed [EXTRACTED 1.00]
- **Python upload to validate to enqueue flow** — app_main_create_audio_job, app_main_enforce_upload_rate_limit, app_db_connect, app_queue_redisjobqueue [EXTRACTED 0.75]
- **TS upload to validate to enqueue flow** — src_server_buildserver, src_server_enforceuploadratelimit, src_db_pool, src_queue_redisjobqueue [EXTRACTED 0.75]
- **Parallel FastAPI and Fastify API contract implementations** — app_main_create_audio_job, src_server_buildserver, app_main_slidingwindowratelimiter, src_rate_limit_slidingwindowratelimiter [INFERRED 0.75]
- **Audio Job Upload & Status Screen** — components_audio_job_client_audiojobclient, ui_card_card, ui_button_button, ui_progress_progress [INFERRED 0.85]
- **Audio Job API Contract Schema** — src_contracts_audiojobcreated, src_contracts_audiojobstatus, src_contracts_audiojobresult, src_contracts_summary, src_contracts_transcriptsegment [INFERRED 0.85]

## Communities (80 total, 17 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.06
Nodes (83): bytes, Any, float, str, Any, int, Path, str (+75 more)

### Community 1 - "Community 1"
Cohesion: 0.07
Nodes (51): connect(), parse_json(), artifact_storage_keys(), create_audio_job(), delete_audio_job(), _enforce_upload_rate_limit(), error_response(), get_audio_job() (+43 more)

### Community 2 - "Community 2"
Cohesion: 0.09
Nodes (49): groupWordsBySpeaker(), normalizeSpeaker(), assertMockOnly(), MediaReporter, PipelineStage, ProcessedResult, StageReporter, TranscriptSegment (+41 more)

### Community 3 - "Community 3"
Cohesion: 0.06
Nodes (62): Single source of truth for the AudioScratch2 database schema.  The SQL file li, Protocol, Any, bool, int, object, str, UUID (+54 more)

### Community 4 - "Community 4"
Cohesion: 0.10
Nodes (20): RateLimitCheckResult, SlidingWindowRateLimiter, allowedOrigins, artifactStorageKeys(), buildServer(), BuildServerOptions, enforceUploadRateLimit(), error() (+12 more)

### Community 5 - "Community 5"
Cohesion: 0.29
Nodes (19): pool, ensureSchema, activeWorkerStatuses, claimQueuedJob(), JobQueue, log(), markCompleted(), markFailed() (+11 more)

### Community 6 - "Community 6"
Cohesion: 0.13
Nodes (12): initialJobState, JobAction, JobState, Props, statusTranslations, UploadPhase, CardContent, CardDescription (+4 more)

### Community 7 - "Community 7"
Cohesion: 0.19
Nodes (12): devDependencies, postcss, tailwindcss, @tailwindcss/postcss, @types/node, @types/react, @types/react-dom, typescript (+4 more)

### Community 8 - "Community 8"
Cohesion: 0.06
Nodes (35): For --cluster-only, For git commit hook, For /graphify add, For /graphify explain, For /graphify path, For /graphify query, For native CLAUDE.md integration, For --update (incremental re-extraction) (+27 more)

### Community 9 - "Community 9"
Cohesion: 0.06
Nodes (30): For --cluster-only, For git commit hook, For /graphify add, For /graphify explain, For /graphify path, For /graphify query, For native CLAUDE.md integration, For --update (incremental re-extraction) (+22 more)

### Community 10 - "Community 10"
Cohesion: 0.09
Nodes (15): RedisLike, int, object, str, FakeAcquire, FakeConnection, FakePool, FakeRedis (+7 more)

### Community 11 - "Community 11"
Cohesion: 0.07
Nodes (30): compilerOptions, module, moduleResolution, outDir, skipLibCheck, strict, target, types (+22 more)

### Community 12 - "Community 12"
Cohesion: 0.12
Nodes (20): dependencies, fastify, @fastify/cors, @fastify/multipart, pg, redis, devDependencies, @types/node (+12 more)

### Community 13 - "Community 13"
Cohesion: 0.11
Nodes (18): dependencies, @audioscratch/shared, pg, redis, devDependencies, @types/node, @types/pg, typescript (+10 more)

### Community 14 - "Community 14"
Cohesion: 0.18
Nodes (20): Any, bool, float, int, Path, str, _install_fake_faster_whisper(), test_faster_whisper_model_is_singleton_with_same_options() (+12 more)

### Community 15 - "Community 15"
Cohesion: 0.29
Nodes (6): private, engines, node, name, private, workspaces

### Community 16 - "Community 16"
Cohesion: 0.14
Nodes (7): _FakeAcquiredConnection, _FakePool, _FakeQueue, Regression test: STAGE_TO_ERROR_CODE and INTERNAL_ERROR must be     importable, When process_audio raises a RuntimeError during transcribing, the job     must, test_handle_job_marks_failed_with_stage_specific_error_code(), test_worker_main_exposes_stage_error_constants()

### Community 17 - "Community 17"
Cohesion: 0.09
Nodes (10): RedisJobQueue, RedisJobQueue, RedisLike, normalizeStreamRead(), RedisLike, RedisStreamMessage, RedisStreamRead, FakeRedis (+2 more)

### Community 18 - "Community 18"
Cohesion: 0.21
Nodes (12): audio.media.results stream, audio.media.tasks stream, DbMediaPolicy (future), EnvMediaPolicy, FFmpeg / ffprobe, media-ts (media/ingest service), MediaExtractor seam, MediaPolicy seam (+4 more)

### Community 19 - "Community 19"
Cohesion: 0.22
Nodes (12): devDependencies, typescript, vitest, main, name, private, scripts, test (+4 more)

### Community 20 - "Community 20"
Cohesion: 0.09
Nodes (21): ADR-001: Use A Deterministic Pipeline For MVP, ADR-002: Do Not Use LangChain In MVP, ADR-003: Consider LangGraph Later, Not Now, ADR-004: Use FastAPI For The Service Layer, ADR-005: Use Next.js Only For UI And BFF Behavior, ADR-006: Use faster-whisper For ASR, ADR-007: Use pyannote For Speaker Diarization, ADR-008: Use Host Ollama First (+13 more)

### Community 21 - "Community 21"
Cohesion: 0.20
Nodes (10): redis container service, audio.*.dlq dead-letter streams, DB heartbeat stale-job sweep, Redis Streams service bus, XAUTOCLAIM crash recovery, ADR-003 Consider LangGraph later, LangGraph overview, Redis Streams documentation (+2 more)

### Community 22 - "Community 22"
Cohesion: 0.22
Nodes (10): api-py service (legacy python profile), worker-py service (legacy python profile), ADR-004 FastAPI service layer (superseded), ADR-009 Python worker for prod ML (superseded), ADR-014 TypeScript owns API+orchestration, ADR-016 Drop dual API runtime, delete Python, whisper.cpp (rejected Node ASR option), Python reduced to inference core (+2 more)

### Community 23 - "Community 23"
Cohesion: 0.22
Nodes (10): GET /v1/events, audio.events stream, audio.jobs stream, audio.model.tasks stream, job_events table, Speaker Alignment, worker-ts (orchestrator), ADR-015 Model steps via task/result streams (+2 more)

### Community 24 - "Community 24"
Cohesion: 0.22
Nodes (10): postgres container service, AudioScratch2 HTTP API (/v1), Upload rate limiting, api-ts (Fastify API service), audio.events.notify pub/sub wakeup, Keycloak OIDC, PostgreSQL (source of truth), web (Next.js dashboard) (+2 more)

### Community 25 - "Community 25"
Cohesion: 0.20
Nodes (10): audio.model.results stream, model-py (Python ASR/diarization sidecar), Shared storage (uploads + WAV), ADR-006 Use faster-whisper for ASR, ADR-007 Use pyannote for diarization, CPU-only production VM profile, faster-whisper repository, pyannote speaker-diarization-community-1 (+2 more)

### Community 26 - "Community 26"
Cohesion: 0.20
Nodes (9): compilerOptions, module, moduleResolution, outDir, skipLibCheck, strict, target, types (+1 more)

### Community 27 - "Community 27"
Cohesion: 0.25
Nodes (9): Error Codes, POST /v1/audio-jobs/{id}/resume, audioscratch-admin role, Auth Boundary, Auto-retry then failed_resumable recovery, Failure classification (transient vs permanent), AUTH_MODE=trusted-proxy (future), ADR-010 External Keycloak direct OIDC (+1 more)

### Community 28 - "Community 28"
Cohesion: 0.22
Nodes (8): compilerOptions, declaration, module, moduleResolution, skipLibCheck, strict, target, include

### Community 29 - "Community 29"
Cohesion: 0.29
Nodes (7): Job state machine, jobs table, ADR-001 Deterministic pipeline for MVP, ADR-002 No LangChain in MVP, packages/db (schema/migration owner), Deterministic processing pipeline, No LangChain for MVP

### Community 30 - "Community 30"
Cohesion: 0.14
Nodes (8): createStreamEnvelope(), defaultMediaPolicy, OrchestratorDb, OrchestratorPublisher, WorkerOrchestrator, WorkerOrchestratorOptions, FakeDb, FakePublisher

### Community 31 - "Community 31"
Cohesion: 0.10
Nodes (20): Architecture, ASR, Audio Normalization (`services/media-ts`), Backend Responsibilities, Container Layout, Dashboard API, Database Model, Diarization (+12 more)

### Community 32 - "Community 32"
Cohesion: 0.14
Nodes (20): scripts, dev, dev:py, dev:ts, docker:config, down:all, lint, models:model-py (+12 more)

### Community 33 - "Community 33"
Cohesion: 0.12
Nodes (16): AudioScratch2 Project Brief, Development Flow, Non-Goals For MVP, Portal Future, Preferred Path Notes, Primary Recommendation, Processing Flow, Purpose (+8 more)

### Community 34 - "Community 34"
Cohesion: 0.40
Nodes (5): Local LLM provider (Ollama / OpenAI-compatible), ADR-008 Use host Ollama first, LM Studio OpenAI-compatible endpoint, qwen3.5:4b summary model recommendation, Structured LLM summary schema

### Community 38 - "Community 38"
Cohesion: 0.12
Nodes (15): dependencies, @audioscratch/shared, devDependencies, @types/node, typescript, vitest, name, private (+7 more)

### Community 42 - "Community 42"
Cohesion: 0.67
Nodes (3): ADR-012 Standalone Next.js, portal multi-zone, Next.js Multi-Zones, Portal integration (Next.js Multi-Zones / angie)

### Community 43 - "Community 43"
Cohesion: 0.40
Nodes (4): hooks, PreToolUse, python.analysis.extraPaths, python.defaultInterpreterPath

### Community 47 - "Community 47"
Cohesion: 0.17
Nodes (13): activeJobStatuses, ApiError, audioStreamNames, CreateStreamEnvelopeInput, JobEventPayload, jobStatuses, MediaPolicy, MediaResultMessage (+5 more)

### Community 49 - "Community 49"
Cohesion: 0.14
Nodes (13): API Design, Authentication And Authorization, Base URL, DELETE /v1/audio-jobs/{job_id}, Error Shape, GET /v1/audio-jobs, GET /v1/audio-jobs/{job_id}, GET /v1/audio-jobs/{job_id}/result (+5 more)

### Community 50 - "Community 50"
Cohesion: 0.14
Nodes (13): Architecture At A Glance, AudioScratch2, Documentation Map, Features, GitHub Flow, Mock development (no model downloads), Portal Integration Direction, Production MVP Environment (+5 more)

### Community 52 - "Community 52"
Cohesion: 0.16
Nodes (4): ApiDb, ApiRedis, FakeDb, FakeRedis

### Community 54 - "Community 54"
Cohesion: 0.23
Nodes (12): Page(), AudioJobClient(), jobReducer(), jobs table, SCHEMA_SQL, AudioJobCreated, AudioJobResult, AudioJobStatus (+4 more)

### Community 55 - "Community 55"
Cohesion: 0.24
Nodes (10): ensureSchema(), here, schemaPath, schemaSql, ensureSchema(), here, pool, schemaPath (+2 more)

### Community 56 - "Community 56"
Cohesion: 0.15
Nodes (5): FakePool, FakeRedis, pool, queue, redis

### Community 57 - "Community 57"
Cohesion: 0.27
Nodes (9): build_mock_result(), build_retryable_error(), ModelTask, validate_model_task(), Any, test_build_mock_result_returns_asr_and_diarization_payloads(), test_retryable_resource_failure_result_is_transient(), test_validate_model_task_requires_normalized_storage_key() (+1 more)

### Community 58 - "Community 58"
Cohesion: 0.17
Nodes (12): dependencies, @audioscratch/shared, class-variance-authority, clsx, lucide-react, next, @radix-ui/react-label, @radix-ui/react-progress (+4 more)

### Community 59 - "Community 59"
Cohesion: 0.18
Nodes (10): ASR Model Recommendation, Benchmark Script Goals, Detected Local Tools, Diarization Recommendation, Docker GPU Notes, Installed Ollama Model, LLM Recommendation, Local Tooling, Production VM, And Model Plan (+2 more)

### Community 60 - "Community 60"
Cohesion: 0.18
Nodes (10): compilerOptions, esModuleInterop, module, moduleResolution, outDir, skipLibCheck, strict, target (+2 more)

### Community 61 - "Community 61"
Cohesion: 0.22
Nodes (6): PipelineStage, DeadLetterPayload, HandleMessageOptions, RedisStreamsLike, StreamMessageFields, FakeRedisStreams

### Community 62 - "Community 62"
Cohesion: 0.29
Nodes (8): createMediaResult(), CreateMediaResultInput, defaultMediaPolicy, MediaProbe, rejected(), WavExtractor, FakeExtractor, validAudioProbe

### Community 63 - "Community 63"
Cohesion: 0.22
Nodes (8): ASR And Diarization, Auth And Portal Integration, Local Runtime, Next.js, Notes From Sources, References, Service Bus And TypeScript Runtime, Workflow Libraries

### Community 64 - "Community 64"
Cohesion: 0.25
Nodes (7): devDependencies, vitest, name, scripts, test, type, version

### Community 65 - "Community 65"
Cohesion: 0.25
Nodes (7): 1. Architecture, 2. Processing Pipeline, 3. Modules, 4. Redis Streams And Events, 5. Key Design Choices, 6. Target Hardware, AudioScratch2 - Project Presentation

### Community 67 - "Community 67"
Cohesion: 0.50
Nodes (3): Answer, Q: Why does Redis connect Community 4 to Community 8, Community 10, Community 11?, Source Nodes

### Community 68 - "Community 68"
Cohesion: 0.50
Nodes (3): Answer, Q: What pure CPU and RAM VM environment can run AudioScratch2 without video RAM?, Source Nodes

### Community 69 - "Community 69"
Cohesion: 0.50
Nodes (3): Button, ButtonProps, buttonVariants

## Knowledge Gaps
- **415 isolated node(s):** `securityHeaders`, `nextConfig`, `dev`, `build`, `start` (+410 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **17 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `RedisJobQueue` connect `Community 17` to `Community 1`, `Community 4`, `Community 5`, `Community 56`, `Community 30`?**
  _High betweenness centrality (0.157) - this node is a cross-community bridge._
- **Why does `RedisJobQueue` connect `Community 1` to `Community 17`, `Community 10`, `Community 3`?**
  _High betweenness centrality (0.150) - this node is a cross-community bridge._
- **Why does `handle_job()` connect `Community 3` to `Community 16`, `Community 1`, `Community 0`?**
  _High betweenness centrality (0.080) - this node is a cross-community bridge._
- **Are the 20 inferred relationships involving `RedisJobQueue` (e.g. with `SlidingWindowRateLimiter` and `RedisJobQueue`) actually correct?**
  _`RedisJobQueue` has 20 INFERRED edges - model-reasoned connections that need verification._
- **What connects `securityHeaders`, `nextConfig`, `dev` to the rest of the system?**
  _428 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.05616605616605617 - nodes in this community are weakly interconnected._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.07319347319347319 - nodes in this community are weakly interconnected._