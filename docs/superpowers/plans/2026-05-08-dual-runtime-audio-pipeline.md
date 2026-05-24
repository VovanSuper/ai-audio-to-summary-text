# Dual Runtime Audio Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Dockerized audio upload, validation, transcription, speaker-labeling, and summary MVP in both Python and TypeScript.

**Architecture:** A shared Next.js UI talks to one of two compatible APIs. Python and TypeScript workers consume the same Redis queue and persist the same PostgreSQL job result shape.

**Tech Stack:** Docker Compose, Next.js 16.2, Node.js 24, Fastify, FastAPI, PostgreSQL, Redis, FFmpeg, Ollama.

---

### Task 1: Shared Contracts And Docker

**Files:**
- Create: `package.json`
- Create: `docker-compose.yml`
- Create: `.env.example`
- Create: `packages/shared/src/contracts.ts`

- [x] Define shared job statuses and response contracts.
- [x] Define Docker Compose services for Python and TypeScript runtime profiles.
- [x] Configure common Postgres, Redis, Ollama, and storage volumes.

### Task 2: Python Runtime

**Files:**
- Create: `services/api-py/app/main.py`
- Create: `services/api-py/app/db.py`
- Create: `services/api-py/tests/test_contracts.py`
- Create: `services/worker-py/worker/main.py`
- Create: `services/worker-py/worker/pipeline.py`
- Create: `services/worker-py/tests/test_pipeline.py`

- [x] Implement FastAPI upload and job read endpoints.
- [x] Implement Redis queue publishing.
- [x] Implement worker validation, normalization, mock ASR, mock diarization, and summary provider adapters.
- [x] Add tests for media signature detection and result shaping.

### Task 3: TypeScript Runtime

**Files:**
- Create: `services/api-ts/src/server.ts`
- Create: `services/api-ts/src/db.ts`
- Create: `services/api-ts/test/media.test.ts`
- Create: `services/worker-ts/src/main.ts`
- Create: `services/worker-ts/src/pipeline.ts`
- Create: `services/worker-ts/test/pipeline.test.ts`

- [x] Implement Fastify upload and job read endpoints.
- [x] Implement Redis queue publishing.
- [x] Implement worker validation, normalization, mock ASR, mock diarization, and summary provider adapters.
- [x] Add tests for media signature detection and result shaping.

### Task 4: Web UI

**Files:**
- Create: `apps/web/src/app/page.tsx`
- Create: `apps/web/src/components/audio-job-client.tsx`

- [x] Implement upload form.
- [x] Poll job status.
- [x] Render final summary and speaker transcript.

### Task 5: Verification

**Files:**
- Modify: `README.md`
- Modify: `docs/ARCHITECTURE.md`
- Modify: `docs/IMPLEMENTATION_PLAN.md`

- [x] Document Python and TypeScript flows.
- [ ] Run frontend/type tests.
- [ ] Run Python tests.
- [ ] Run Docker Compose config/build checks.
