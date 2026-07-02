# Graph Report - AudioScratch2  (2026-06-19)

## Corpus Check
- 139 files · ~78,612 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1395 nodes · 2362 edges · 107 communities (87 shown, 20 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 119 edges (avg confidence: 0.76)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `46a7ae1a`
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
- [[_COMMUNITY_Community 51|Community 51]]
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
- [[_COMMUNITY_Community 80|Community 80]]
- [[_COMMUNITY_Community 81|Community 81]]
- [[_COMMUNITY_Community 82|Community 82]]
- [[_COMMUNITY_Community 83|Community 83]]
- [[_COMMUNITY_Community 84|Community 84]]
- [[_COMMUNITY_Community 85|Community 85]]
- [[_COMMUNITY_Community 86|Community 86]]
- [[_COMMUNITY_Community 87|Community 87]]
- [[_COMMUNITY_Community 88|Community 88]]
- [[_COMMUNITY_Community 89|Community 89]]
- [[_COMMUNITY_Community 90|Community 90]]
- [[_COMMUNITY_Community 91|Community 91]]
- [[_COMMUNITY_Community 92|Community 92]]
- [[_COMMUNITY_Community 93|Community 93]]
- [[_COMMUNITY_Community 94|Community 94]]
- [[_COMMUNITY_Community 95|Community 95]]
- [[_COMMUNITY_Community 96|Community 96]]
- [[_COMMUNITY_Community 97|Community 97]]
- [[_COMMUNITY_Community 98|Community 98]]
- [[_COMMUNITY_Community 99|Community 99]]
- [[_COMMUNITY_Community 100|Community 100]]
- [[_COMMUNITY_Community 101|Community 101]]
- [[_COMMUNITY_Community 102|Community 102]]
- [[_COMMUNITY_Community 103|Community 103]]
- [[_COMMUNITY_Community 104|Community 104]]
- [[_COMMUNITY_Community 105|Community 105]]

## God Nodes (most connected - your core abstractions)
1. `RedisJobQueue` - 29 edges
2. `Architecture` - 24 edges
3. `process_audio()` - 21 edges
4. `Architecture Decisions` - 21 edges
5. `scripts` - 18 edges
6. `processAudio()` - 18 edges
7. `AudioScratch2 Project Brief` - 17 edges
8. `SlidingWindowRateLimiter` - 16 edges
9. `handle_job()` - 16 edges
10. `What You Must Do When Invoked` - 16 edges

## Surprising Connections (you probably didn't know these)
- `mediaTask()` --calls--> `createStreamEnvelope()`  [INFERRED]
  services/media-ts/test/media-worker.test.ts → packages/shared/src/contracts.ts
- `Redis Streams service bus` --semantically_similar_to--> `LangGraph deferred to future`  [INFERRED] [semantically similar]
  docs/ARCHITECTURE.md → project.md
- `VSCode Python analysis paths (api-py/worker-py)` --references--> `api-py service (legacy python profile)`  [INFERRED]
  .vscode/settings.json → docker-compose.yml
- `graphify PreToolUse grep-guard hook` --semantically_similar_to--> `graphify hook-check (codex)`  [INFERRED] [semantically similar]
  .claude/settings.json → .codex/hooks.json
- `main()` --calls--> `ensureConsumerGroup()`  [INFERRED]
  services/media-ts/src/main.ts → packages/shared/src/bus-runtime.ts

## Import Cycles
- 1-file cycle: `services/api-py/app/main.py -> services/api-py/app/main.py`
- 3-file cycle: `services/api-py/app/main.py -> services/worker-py/worker/main.py -> services/worker-py/worker/job_repository.py -> services/api-py/app/main.py`
- 3-file cycle: `services/api-py/app/main.py -> services/worker-py/worker/main.py -> services/worker-py/worker/model_cache.py -> services/api-py/app/main.py`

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

## Communities (107 total, 20 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.26
Nodes (25): Any, bool, int, str, test_ollama_json_helpers_strip_fences_and_normalize_contract(), add_summary_warning(), as_text(), as_text_list() (+17 more)

### Community 1 - "Community 1"
Cohesion: 0.06
Nodes (65): connect(), parse_json(), artifact_storage_keys(), create_audio_job(), delete_audio_job(), _enforce_upload_rate_limit(), error_response(), get_audio_job() (+57 more)

### Community 2 - "Community 2"
Cohesion: 0.07
Nodes (56): OrchestratorDb, OrchestratorPublisher, SummaryProvider, WorkerOrchestratorOptions, groupWordsBySpeaker(), normalizeSpeaker(), assertMockOnly(), MediaReporter (+48 more)

### Community 4 - "Community 4"
Cohesion: 0.16
Nodes (11): Queryable, allowedOrigins, BuildServerOptions, jobCreatedPayload(), owner(), parsedMaxUpload, safeDisplayFilename(), serializeJob() (+3 more)

### Community 5 - "Community 5"
Cohesion: 0.10
Nodes (13): Queryable, groupForStream(), jsonColumns, normalizeStreamRead(), patchColumns, PostgresOrchestratorDb, readAndHandleWorkerMessage(), ReadWorkerMessageOptions (+5 more)

### Community 6 - "Community 6"
Cohesion: 0.08
Nodes (27): Page(), AudioJobClient(), initialJobState, JobAction, jobReducer(), JobState, Props, statusTranslations (+19 more)

### Community 7 - "Community 7"
Cohesion: 0.25
Nodes (8): devDependencies, postcss, tailwindcss, @tailwindcss/postcss, @types/node, @types/react, @types/react-dom, typescript

### Community 8 - "Community 8"
Cohesion: 0.06
Nodes (35): For --cluster-only, For git commit hook, For /graphify add, For /graphify explain, For /graphify path, For /graphify query, For native CLAUDE.md integration, For --update (incremental re-extraction) (+27 more)

### Community 9 - "Community 9"
Cohesion: 0.06
Nodes (30): For --cluster-only, For git commit hook, For /graphify add, For /graphify explain, For /graphify path, For /graphify query, For native CLAUDE.md integration, For --update (incremental re-extraction) (+22 more)

### Community 10 - "Community 10"
Cohesion: 0.12
Nodes (17): FakeAcquire, FakeConnection, FakePool, _has_event(), test_cleanup_old_jobs_handles_null_metadata(), test_cleanup_old_jobs_returns_storage_keys_for_each_deleted_row(), test_warn_default_password_in_production_passes_in_dev(), test_warn_default_password_in_production_passes_with_strong_password() (+9 more)

### Community 11 - "Community 11"
Cohesion: 0.10
Nodes (22): compilerOptions, types, extends, include, compilerOptions, types, extends, include (+14 more)

### Community 12 - "Community 12"
Cohesion: 0.19
Nodes (13): name, private, type, version, devDependencies, typescript, vitest, main (+5 more)

### Community 13 - "Community 13"
Cohesion: 0.11
Nodes (18): dependencies, @audioscratch/shared, pg, redis, devDependencies, @types/node, @types/pg, typescript (+10 more)

### Community 14 - "Community 14"
Cohesion: 0.26
Nodes (15): Any, bool, float, int, Path, str, test_format_asr_progress_reports_elapsed_time_without_completed_audio(), _faster_whisper_cache_key() (+7 more)

### Community 15 - "Community 15"
Cohesion: 0.25
Nodes (7): devDependencies, esbuild, engines, node, name, private, workspaces

### Community 16 - "Community 16"
Cohesion: 0.18
Nodes (10): compilerOptions, esModuleInterop, lib, module, moduleResolution, noEmit, resolveJsonModule, skipLibCheck (+2 more)

### Community 17 - "Community 17"
Cohesion: 0.14
Nodes (22): buildIssuePayload(), collectPlannedIssues(), encodeProjectId(), ensureLabels(), ensureMilestones(), GitLabClient, loadEnvFile(), loadPlan() (+14 more)

### Community 18 - "Community 18"
Cohesion: 0.21
Nodes (12): audio.media.results stream, audio.media.tasks stream, DbMediaPolicy (future), EnvMediaPolicy, FFmpeg / ffprobe, media-ts (media/ingest service), MediaExtractor seam, MediaPolicy seam (+4 more)

### Community 19 - "Community 19"
Cohesion: 0.20
Nodes (16): asString(), AuthConfig, authConfigFromEnv(), bearerToken(), collectRoles(), createJoseVerifier(), createPrincipalResolver(), extractPrincipalFromClaims() (+8 more)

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
Cohesion: 0.24
Nodes (18): main(), main(), ensureSchema, activeWorkerStatuses, claimQueuedJob(), JobQueue, log(), markCompleted() (+10 more)

### Community 24 - "Community 24"
Cohesion: 0.22
Nodes (10): postgres container service, AudioScratch2 HTTP API (/v1), Upload rate limiting, api-ts (Fastify API service), audio.events.notify pub/sub wakeup, Keycloak OIDC, PostgreSQL (source of truth), web (Next.js dashboard) (+2 more)

### Community 25 - "Community 25"
Cohesion: 0.20
Nodes (10): audio.model.results stream, model-py (Python ASR/diarization sidecar), Shared storage (uploads + WAV), ADR-006 Use faster-whisper for ASR, ADR-007 Use pyannote for diarization, CPU-only production VM profile, faster-whisper repository, pyannote speaker-diarization-community-1 (+2 more)

### Community 26 - "Community 26"
Cohesion: 0.47
Nodes (4): runHealthcheck(), checkTcpEndpoint(), parseTcpEndpoint(), TcpEndpoint

### Community 27 - "Community 27"
Cohesion: 0.25
Nodes (9): Error Codes, POST /v1/audio-jobs/{id}/resume, audioscratch-admin role, Auth Boundary, Auto-retry then failed_resumable recovery, Failure classification (transient vs permanent), AUTH_MODE=trusted-proxy (future), ADR-010 External Keycloak direct OIDC (+1 more)

### Community 29 - "Community 29"
Cohesion: 0.29
Nodes (7): Job state machine, jobs table, ADR-001 Deterministic pipeline for MVP, ADR-002 No LangChain in MVP, packages/db (schema/migration owner), Deterministic processing pipeline, No LangChain for MVP

### Community 30 - "Community 30"
Cohesion: 0.27
Nodes (4): createStreamEnvelope(), modelProviderConfig(), summaryProviderFromEnv(), WorkerOrchestrator

### Community 31 - "Community 31"
Cohesion: 0.08
Nodes (25): Architecture, ASR, Audio Normalization (`services/media-ts`), Backend Responsibilities, Bus Configuration, Container Layout, Dashboard API, Database Model (+17 more)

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
Cohesion: 0.18
Nodes (10): Configure Environment, Create Issues, Create Missing Labels And Milestones, Custom Backlog File, Dry Run, Find The Project ID, Prerequisites, Safety Notes (+2 more)

### Community 42 - "Community 42"
Cohesion: 0.67
Nodes (3): ADR-012 Standalone Next.js, portal multi-zone, Next.js Multi-Zones, Portal integration (Next.js Multi-Zones / angie)

### Community 43 - "Community 43"
Cohesion: 0.40
Nodes (4): hooks, PreToolUse, python.analysis.extraPaths, python.defaultInterpreterPath

### Community 47 - "Community 47"
Cohesion: 0.13
Nodes (22): activeJobStatuses, allowedKindsFromEnv(), ApiError, AudioJobListItem, CreateStreamEnvelopeInput, deadLetterStreamNames, defaultMediaPolicy, JobEventPayload (+14 more)

### Community 49 - "Community 49"
Cohesion: 0.14
Nodes (13): API Design, Authentication And Authorization, Base URL, DELETE /v1/audio-jobs/{job_id}, Error Shape, GET /v1/audio-jobs, GET /v1/audio-jobs/{job_id}, GET /v1/audio-jobs/{job_id}/result (+5 more)

### Community 50 - "Community 50"
Cohesion: 0.14
Nodes (13): Architecture At A Glance, AudioScratch2, Documentation Map, Features, GitHub Flow, Mock development (no model downloads), Portal Integration Direction, Production MVP Environment (+5 more)

### Community 51 - "Community 51"
Cohesion: 0.12
Nodes (15): Definition Of Done, Definition Of Ready, Delivery Constraint, Delivery Strategy, Delivery Visualization, Implemented Day 01 Baseline, Implemented Day 02 Baseline, Implemented T08 — Media validation primitives (+7 more)

### Community 52 - "Community 52"
Cohesion: 0.25
Nodes (4): RateLimitCheckResult, SlidingWindowRateLimiter, blocked, limiter

### Community 54 - "Community 54"
Cohesion: 0.29
Nodes (5): artifactStorageKeys(), buildServer(), error(), authConfig, makeApp()

### Community 55 - "Community 55"
Cohesion: 0.20
Nodes (3): ApiDb, FakeDb, FakeDb

### Community 56 - "Community 56"
Cohesion: 0.14
Nodes (7): _FakeAcquiredConnection, _FakePool, _FakeQueue, Regression test: STAGE_TO_ERROR_CODE and INTERNAL_ERROR must be     importable, When process_audio raises a RuntimeError during transcribing, the job     must, test_handle_job_marks_failed_with_stage_specific_error_code(), test_worker_main_exposes_stage_error_constants()

### Community 57 - "Community 57"
Cohesion: 0.07
Nodes (56): Diarizer, build_mock_result(), build_retryable_error(), ModelTask, validate_model_task(), assign_speakers_to_words(), diarize_audio(), extract_diarization_turns() (+48 more)

### Community 58 - "Community 58"
Cohesion: 0.17
Nodes (12): dependencies, @audioscratch/shared, class-variance-authority, clsx, lucide-react, next, @radix-ui/react-label, @radix-ui/react-progress (+4 more)

### Community 59 - "Community 59"
Cohesion: 0.18
Nodes (10): ASR Model Recommendation, Benchmark Script Goals, Detected Local Tools, Diarization Recommendation, Docker GPU Notes, Installed Ollama Model, LLM Recommendation, Local Tooling, Production VM, And Model Plan (+2 more)

### Community 60 - "Community 60"
Cohesion: 0.22
Nodes (8): compilerOptions, types, extends, include, compilerOptions, types, extends, include

### Community 61 - "Community 61"
Cohesion: 0.22
Nodes (6): PipelineStage, DeadLetterPayload, HandleMessageOptions, RedisStreamsLike, StreamMessageFields, FakeRedisStreams

### Community 62 - "Community 62"
Cohesion: 0.07
Nodes (44): createMediaResult(), CreateMediaResultInput, defaultProbeRunner(), detectMediaSignature(), execFileAsync, ffprobe(), firstUsableDuration(), isMpegAudioFrameSync() (+36 more)

### Community 63 - "Community 63"
Cohesion: 0.22
Nodes (8): ASR And Diarization, Auth And Portal Integration, Local Runtime, Next.js, Notes From Sources, References, Service Bus And TypeScript Runtime, Workflow Libraries

### Community 64 - "Community 64"
Cohesion: 0.18
Nodes (12): devDependencies, vitest, name, private, scripts, test, type, version (+4 more)

### Community 65 - "Community 65"
Cohesion: 0.25
Nodes (7): 1. Architecture, 2. Processing Pipeline, 3. Modules, 4. Redis Streams And Events, 5. Key Design Choices, 6. Target Hardware, AudioScratch2 - Project Presentation

### Community 66 - "Community 66"
Cohesion: 0.22
Nodes (8): Current Context, Data Flow, Design, Goal, Scope, Security And Operations, T08 Media Validation Design, Testing

### Community 67 - "Community 67"
Cohesion: 0.50
Nodes (3): Answer, Q: Why does Redis connect Community 4 to Community 8, Community 10, Community 11?, Source Nodes

### Community 68 - "Community 68"
Cohesion: 0.50
Nodes (3): Answer, Q: What pure CPU and RAM VM environment can run AudioScratch2 without video RAM?, Source Nodes

### Community 69 - "Community 69"
Cohesion: 0.29
Nodes (6): File Structure, T08 Media Validation Implementation Plan, Task 1: Signature Detection, Task 2: Bounded ffprobe Runner, Task 3: Probe Validation And File-Level Validation, Task 4: Docs, Graph, And Final Verification

### Community 80 - "Community 80"
Cohesion: 0.06
Nodes (45): RedisLike, Single source of truth for the AudioScratch2 database schema.  The SQL file li, Protocol, Any, bool, int, object, str (+37 more)

### Community 81 - "Community 81"
Cohesion: 0.29
Nodes (7): dependencies, fastify, @fastify/cors, @fastify/multipart, jose, pg, redis

### Community 82 - "Community 82"
Cohesion: 0.40
Nodes (4): name, private, type, version

### Community 83 - "Community 83"
Cohesion: 0.13
Nodes (8): RedisJobQueue, normalizeStreamRead(), RedisLike, RedisStreamMessage, RedisStreamRead, FakeRedis, queue, redis

### Community 84 - "Community 84"
Cohesion: 0.15
Nodes (5): FakePool, FakeRedis, pool, queue, redis

### Community 85 - "Community 85"
Cohesion: 0.40
Nodes (5): devDependencies, @types/node, @types/pg, typescript, vitest

### Community 86 - "Community 86"
Cohesion: 0.40
Nodes (5): scripts, build, start, test, typecheck

### Community 87 - "Community 87"
Cohesion: 0.40
Nodes (5): scripts, build, start, test, typecheck

### Community 88 - "Community 88"
Cohesion: 0.50
Nodes (4): devDependencies, @types/node, typescript, vitest

### Community 89 - "Community 89"
Cohesion: 0.67
Nodes (3): scripts, test, typecheck

### Community 90 - "Community 90"
Cohesion: 0.67
Nodes (3): dependencies, @audioscratch/shared, redis

### Community 91 - "Community 91"
Cohesion: 0.32
Nodes (9): bootstrapConsumerGroups(), ConsumerGroupRedis, ConsumerGroupSpec, defaultConsumerGroupSpecs, ensureConsumerGroup(), isBusyGroupError(), audioStreamNames, streamConsumerGroups (+1 more)

### Community 92 - "Community 92"
Cohesion: 0.22
Nodes (10): GET /v1/events, audio.events stream, audio.jobs stream, audio.model.tasks stream, job_events table, Speaker Alignment, worker-ts (orchestrator), ADR-015 Model steps via task/result streams (+2 more)

### Community 93 - "Community 93"
Cohesion: 0.50
Nodes (3): entryPoints, external, pkg

### Community 94 - "Community 94"
Cohesion: 0.30
Nodes (10): ensureSchema(), here, pool, schemaPath, schemaSql, ensureSchema(), here, pool (+2 more)

### Community 95 - "Community 95"
Cohesion: 0.25
Nodes (7): Design, Error Codes, Goal, Scope, Security And Operations, T09 Media Normalization Design, Testing

### Community 96 - "Community 96"
Cohesion: 0.29
Nodes (6): File Structure, T09 Media Normalization Implementation Plan, Task 1: Env-Driven MediaPolicy, Task 2: File-Size Validation, Task 3: FFmpeg Normalization, Task 4: Docs, Graph, Verification

### Community 98 - "Community 98"
Cohesion: 0.12
Nodes (17): bytes, Any, float, test_detect_audio_signature_accepts_modern_audio_headers(), test_detect_audio_signature_rejects_plain_text_disguised_as_audio(), test_mock_summary_uses_russian_transcript_and_speaker_notes(), test_openai_compatible_summary_retries_once_after_invalid_json(), test_openai_compatible_summary_uses_lm_studio_chat_completions() (+9 more)

### Community 99 - "Community 99"
Cohesion: 0.27
Nodes (12): Any, float, str, test_assign_speakers_to_words_marks_unknown_without_overlap(), test_assign_speakers_to_words_uses_maximum_overlap(), test_assign_speakers_to_words_uses_tolerance_for_small_boundary_gaps(), test_group_words_by_speaker_merges_adjacent_words(), assign_speakers_to_words() (+4 more)

### Community 100 - "Community 100"
Cohesion: 0.30
Nodes (11): Any, int, Path, str, test_extract_diarization_turns_supports_pyannote_v4_output(), test_resolve_diarization_kwargs_prefers_exact_speaker_count(), test_resolve_diarization_kwargs_supports_min_max_speaker_hints(), diarize_audio() (+3 more)

### Community 101 - "Community 101"
Cohesion: 0.35
Nodes (11): Any, int, Path, str, STAGE_TO_ERROR_CODE map, openai_compatible_summary(), process_audio(), report_media_info() (+3 more)

### Community 102 - "Community 102"
Cohesion: 0.44
Nodes (8): Any, float, Path, str, ffprobe(), normalize_audio(), run_json_command(), validate_probe()

### Community 104 - "Community 104"
Cohesion: 0.60
Nodes (5): _install_fake_faster_whisper(), test_faster_whisper_model_is_singleton_with_same_options(), test_faster_whisper_model_reloads_when_model_changes(), test_faster_whisper_model_reloads_when_options_change(), test_reset_clears_cache()

## Knowledge Gaps
- **474 isolated node(s):** `securityHeaders`, `nextConfig`, `dev`, `build`, `start` (+469 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **20 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `RedisJobQueue` connect `Community 83` to `Community 1`, `Community 4`, `Community 84`, `Community 54`, `Community 23`, `Community 30`?**
  _High betweenness centrality (0.101) - this node is a cross-community bridge._
- **Why does `RedisJobQueue` connect `Community 1` to `Community 80`, `Community 83`?**
  _High betweenness centrality (0.099) - this node is a cross-community bridge._
- **Why does `buildServer()` connect `Community 54` to `Community 1`, `Community 3`, `Community 4`, `Community 47`, `Community 19`, `Community 83`, `Community 23`?**
  _High betweenness centrality (0.074) - this node is a cross-community bridge._
- **Are the 20 inferred relationships involving `RedisJobQueue` (e.g. with `SlidingWindowRateLimiter` and `RedisJobQueue`) actually correct?**
  _`RedisJobQueue` has 20 INFERRED edges - model-reasoned connections that need verification._
- **What connects `securityHeaders`, `nextConfig`, `dev` to the rest of the system?**
  _487 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.060694579681921455 - nodes in this community are weakly interconnected._
- **Should `Community 2` be split into smaller, more focused modules?**
  _Cohesion score 0.06881287726358148 - nodes in this community are weakly interconnected._