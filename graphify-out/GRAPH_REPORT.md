# Graph Report - D:\AudioScratch2  (2026-05-28)

## Corpus Check
- Corpus is ~22,279 words - fits in a single context window. You may not need a graph.

## Summary
- 406 nodes · 668 edges · 27 communities (21 shown, 6 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 35 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Pipeline Summary Speaker|Pipeline Summary Speaker]]
- [[_COMMUNITY_Pipeline Summary Normalize|Pipeline Summary Normalize]]
- [[_COMMUNITY_Job Contracts Get|Job Contracts Get]]
- [[_COMMUNITY_Package React Radix|Package React Radix]]
- [[_COMMUNITY_Package Dependencies Fastify|Package Dependencies Fastify]]
- [[_COMMUNITY_Card Job Client|Card Job Client]]
- [[_COMMUNITY_Tsconfig Compiler Options|Tsconfig Compiler Options]]
- [[_COMMUNITY_Package Dev Prod|Package Dev Prod]]
- [[_COMMUNITY_Models Cache Configured|Models Cache Configured]]
- [[_COMMUNITY_Package Dev Dependencies|Package Dev Dependencies]]
- [[_COMMUNITY_Server Media Job|Server Media Job]]
- [[_COMMUNITY_Mark Ensure Schema|Mark Ensure Schema]]
- [[_COMMUNITY_Package Dev Dependencies|Package Dev Dependencies]]
- [[_COMMUNITY_Tsconfig Compiler Options|Tsconfig Compiler Options]]
- [[_COMMUNITY_Model Cache Models|Model Cache Models]]
- [[_COMMUNITY_Tsconfig Compiler Options|Tsconfig Compiler Options]]
- [[_COMMUNITY_Contracts Job Status|Contracts Job Status]]
- [[_COMMUNITY_Tsconfig Compiler Options|Tsconfig Compiler Options]]
- [[_COMMUNITY_Layout Metadata Root|Layout Metadata Root]]
- [[_COMMUNITY_Input Tsx|Input Tsx]]
- [[_COMMUNITY_Settings Python Analysis|Settings Python Analysis]]
- [[_COMMUNITY_Next|Next]]
- [[_COMMUNITY_Tailwind|Tailwind]]
- [[_COMMUNITY_Postcss Mjs|Postcss Mjs]]

## God Nodes (most connected - your core abstractions)
1. `str` - 40 edges
2. `Any` - 30 edges
3. `compilerOptions` - 18 edges
4. `process_audio()` - 15 edges
5. `processAudio()` - 15 edges
6. `scripts` - 11 edges
7. `log()` - 11 edges
8. `openai_compatible_summary()` - 11 edges
9. `parse_json_object()` - 11 edges
10. `error_response()` - 10 edges

## Surprising Connections (you probably didn't know these)
- `test_error_response_uses_shared_shape()` --calls--> `error_response()`  [INFERRED]
  services/api-py/tests/test_contracts.py → services/api-py/app/main.py
- `test_configured_hf_models_includes_enabled_asr_and_diarization()` --calls--> `configured_hf_models()`  [INFERRED]
  services/worker-py/tests/test_model_cache.py → services/worker-py/worker/model_cache.py
- `test_ensure_hf_models_cached_downloads_each_configured_model()` --calls--> `ensure_hf_models_cached()`  [INFERRED]
  services/worker-py/tests/test_model_cache.py → services/worker-py/worker/model_cache.py
- `test_detect_audio_signature_accepts_modern_audio_headers()` --calls--> `detect_audio_signature()`  [INFERRED]
  services/worker-py/tests/test_pipeline.py → services/worker-py/worker/pipeline.py
- `test_detect_audio_signature_rejects_plain_text_disguised_as_audio()` --calls--> `detect_audio_signature()`  [INFERRED]
  services/worker-py/tests/test_pipeline.py → services/worker-py/worker/pipeline.py

## Communities (27 total, 6 thin omitted)

### Community 0 - "Pipeline Summary Speaker"
Cohesion: 0.08
Nodes (70): bytes, float, Path, Any, bool, int, str, test_assign_speakers_to_words_marks_unknown_without_overlap() (+62 more)

### Community 1 - "Pipeline Summary Normalize"
Cohesion: 0.08
Nodes (46): addSummaryWarning(), asText(), asTextList(), detectAudioSignature(), execFileAsync, ffprobe(), firstEnv(), formatAsrProgress() (+38 more)

### Community 2 - "Job Contracts Get"
Cohesion: 0.12
Nodes (28): connect(), parse_json(), artifact_storage_keys(), create_audio_job(), delete_audio_job(), error_response(), get_audio_job(), get_audio_job_result() (+20 more)

### Community 3 - "Package React Radix"
Cohesion: 0.06
Nodes (30): dependencies, @audioscratch/shared, class-variance-authority, clsx, lucide-react, next, @radix-ui/react-label, @radix-ui/react-progress (+22 more)

### Community 4 - "Package Dependencies Fastify"
Cohesion: 0.08
Nodes (24): dependencies, fastify, @fastify/cors, @fastify/multipart, pg, redis, devDependencies, @types/node (+16 more)

### Community 5 - "Card Job Client"
Cohesion: 0.12
Nodes (14): AudioJobClient(), Props, statusTranslations, UploadPhase, Button, ButtonProps, buttonVariants, Card (+6 more)

### Community 6 - "Tsconfig Compiler Options"
Cohesion: 0.09
Nodes (21): compilerOptions, allowJs, baseUrl, esModuleInterop, ignoreDeprecations, incremental, isolatedModules, jsx (+13 more)

### Community 7 - "Package Dev Prod"
Cohesion: 0.12
Nodes (16): engines, node, name, private, scripts, dev:py, dev:ts, docker:config (+8 more)

### Community 8 - "Models Cache Configured"
Cohesion: 0.32
Nodes (16): Connection, int, object, Pool, str, UUID, cache_models_with_heartbeat(), ensure_configured_models_cached() (+8 more)

### Community 9 - "Package Dev Dependencies"
Cohesion: 0.13
Nodes (14): devDependencies, @types/node, @types/pg, typescript, vitest, name, private, scripts (+6 more)

### Community 10 - "Server Media Job"
Cohesion: 0.18
Nodes (6): pool, activeJobStatuses, jobCreatedPayload(), maxUploadBytes, safeDisplayFilename(), response

### Community 11 - "Mark Ensure Schema"
Cohesion: 0.29
Nodes (8): pool, handleJob(), log(), main(), markFailed(), markRejected(), REJECTION_ERRORS, setStatus()

### Community 12 - "Package Dev Dependencies"
Cohesion: 0.18
Nodes (10): devDependencies, typescript, main, name, private, scripts, typecheck, type (+2 more)

### Community 13 - "Tsconfig Compiler Options"
Cohesion: 0.20
Nodes (9): compilerOptions, module, moduleResolution, outDir, skipLibCheck, strict, target, types (+1 more)

### Community 14 - "Model Cache Models"
Cohesion: 0.36
Nodes (8): bool, str, test_configured_hf_models_includes_enabled_asr_and_diarization(), test_ensure_hf_models_cached_downloads_each_configured_model(), configured_hf_models(), _enabled(), ensure_hf_models_cached(), main()

### Community 15 - "Tsconfig Compiler Options"
Cohesion: 0.20
Nodes (9): compilerOptions, module, moduleResolution, outDir, skipLibCheck, strict, target, types (+1 more)

### Community 16 - "Contracts Job Status"
Cohesion: 0.22
Nodes (8): ApiError, AudioJobCreated, AudioJobResult, AudioJobStatus, JobStatus, jobStatuses, Summary, TranscriptSegment

### Community 17 - "Tsconfig Compiler Options"
Cohesion: 0.22
Nodes (8): compilerOptions, declaration, module, moduleResolution, skipLibCheck, strict, target, include

## Knowledge Gaps
- **171 isolated node(s):** `name`, `private`, `workspaces`, `test`, `typecheck` (+166 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **6 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Redis` connect `Package Dependencies Fastify` to `Models Cache Configured`, `Server Media Job`, `Mark Ensure Schema`?**
  _High betweenness centrality (0.230) - this node is a cross-community bridge._
- **Why does `requeue_interrupted_jobs()` connect `Models Cache Configured` to `Package Dependencies Fastify`?**
  _High betweenness centrality (0.181) - this node is a cross-community bridge._
- **Why does `handle_job()` connect `Models Cache Configured` to `Pipeline Summary Speaker`?**
  _High betweenness centrality (0.153) - this node is a cross-community bridge._
- **What connects `name`, `private`, `workspaces` to the rest of the system?**
  _171 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Pipeline Summary Speaker` be split into smaller, more focused modules?**
  _Cohesion score 0.0837138508371385 - nodes in this community are weakly interconnected._
- **Should `Pipeline Summary Normalize` be split into smaller, more focused modules?**
  _Cohesion score 0.08333333333333333 - nodes in this community are weakly interconnected._
- **Should `Job Contracts Get` be split into smaller, more focused modules?**
  _Cohesion score 0.12298387096774194 - nodes in this community are weakly interconnected._