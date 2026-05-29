# AudioScratch2 — Project Presentation

**Local-first audio → transcript → speakers → summary.** Upload an audio file; get back a speaker-labelled Russian transcript and a structured summary. Everything runs on the local machine — no cloud inference.

---

## 1. Architecture

A small set of single-responsibility Docker containers. The API never runs ML inline; it only validates, stores, and enqueues. The worker owns the whole inference pipeline. PostgreSQL is the source of truth; Redis is just a delivery signal.

```mermaid
flowchart TD
    B([Browser]) --> WEB[next.js UI<br/>upload · progress · results]
    WEB -->|REST /v1/audio-jobs| API[API<br/>FastAPI &nbsp;or&nbsp; Fastify]

    API -->|store upload| VOL[(Docker volume<br/>uploads + normalized WAV)]
    API -->|persist job| PG[(PostgreSQL<br/>source of truth)]
    API -->|enqueue job id| RQ[[Redis list<br/>audio-jobs]]

    RQ -->|dequeue + claim| WK[Worker pipeline<br/>Python ML path]
    WK <-->|state · heartbeat · results| PG
    WK <-->|read audio · write WAV| VOL

    WK --> FF[FFmpeg / ffprobe]
    WK --> ASR[faster-whisper]
    WK --> DIA[pyannote]
    WK --> LLM[LM Studio / Ollama]

    WEB -.->|poll status + result| API
```

**Dual runtime.** The API and worker each have a Python and a TypeScript implementation that share one PostgreSQL schema, one Redis queue, and one set of API contracts. The **Python worker is the real ML path** (faster-whisper + pyannote are Python-first); the TypeScript worker is a mock orchestration path for the all-TypeScript profile.

---

## 2. Processing Pipeline

The worker is a deterministic state machine — no agent framework. Each stage writes status, a progress percent, and a heartbeat to PostgreSQL, so the UI streams progress and a crashed job can be recovered.

```mermaid
flowchart LR
    Q([queued]) --> V[validating<br/>signature + ffprobe]
    V -->|bad audio / too long| R([rejected])
    V --> N[normalizing<br/>mono 16 kHz WAV]
    N --> T[transcribing<br/>faster-whisper]
    T --> D[diarizing<br/>pyannote]
    D --> A[aligning<br/>words → speakers]
    A --> S[summarizing<br/>local LLM → JSON]
    S --> C([completed])
    V -.-> F([failed])
    N -.-> F
    T -.-> F
    D -.-> F
    S -.-> F
```

---

## 3. Modules

| Module | Stack | Responsibility |
| --- | --- | --- |
| **Web UI** (`apps/web`) | Next.js App Router, React, Tailwind | Upload form, client-side size hint, status polling, transcript + summary viewer. |
| **API** (`services/api-py`, `services/api-ts`) | FastAPI / Fastify | Validate envelope, stream upload to storage (50 MiB limit), create job row, enqueue, expose status/result/cancel. Never runs ML. |
| **Worker** (`services/worker-py`, `services/worker-ts`) | Python asyncio / Node 24 | Owns the pipeline state machine; claims jobs, runs all stages, persists results, recovers stale jobs. |
| **Validation + media** (`worker/media.py`) | FFmpeg, `ffprobe` | Signature sniffing, codec/duration allowlist, normalization to mono 16 kHz WAV. |
| **Transcription** (`worker/transcription.py`) | faster-whisper / CTranslate2 | Word-timestamped ASR with CUDA/CPU auto-selection and low-VRAM fallbacks. |
| **Diarization + alignment** (`worker/diarization.py`, `worker/alignment.py`) | pyannote.audio | Speaker turns → per-word speaker assignment → grouped speaker segments. |
| **Summarization** (`worker/summary.py`) | LM Studio / Ollama HTTP | Structured JSON summary with schema enforcement, repair, and retry. |
| **Shared contracts** (`packages/shared`) | TypeScript types | Job states, error shape, transcript/summary/result schemas shared across runtimes. |
| **Persistence** (`db.py`, `job_repository.py`) | PostgreSQL, Redis | Jobs/files/segments/summaries tables; atomic job claim + heartbeat recovery; `audio-jobs` queue. |

---

## 4. Selected Models (per module)

| Pipeline module | Engine | Selected model | Why |
| --- | --- | --- | --- |
| **ASR** | faster-whisper (CTranslate2) | `Systran/faster-whisper-large-v3` | Best multilingual (Russian) accuracy on the RTX 3060; `large-v3-turbo-ct2`, `medium`, `small` are env-swappable fallbacks for tighter VRAM. |
| **Diarization** | pyannote.audio | `pyannote/speaker-diarization-community-1` | Strong open speaker-diarization model; supports speaker-count hints and GPU/CPU execution. |
| **Summarization** | LM Studio (OpenAI-compatible) | `google/gemma-4-e4b` | Small (~4B), large context, good Russian structured output; fits the local Docker + ML stack. Ollama `qwen3.5:4b` is the configured alternative. |

Every model is chosen via environment variables (`ASR_MODEL`, `DIARIZATION_MODEL`, `SUMMARY_PROVIDER` + `*_MODEL`), so size/provider can change with **zero code edits**.

---

## 5. Key Design Choices

- **Deterministic pipeline, not an agent framework.** Fixed, auditable stages with explicit inputs/outputs — easy to debug, test, and security-review.
- **PostgreSQL is the source of truth; Redis only delivers job IDs.** Workers claim jobs atomically and refresh a heartbeat; only stale jobs are requeued, so a crash never loses or duplicates work.
- **Untrusted media.** Client MIME type is ignored; UUID storage keys (never the uploaded filename); FFmpeg/ffprobe invoked with argument arrays and timeouts.
- **Local-first.** ASR, diarization, and summarization all run against local models; secrets (`HF_TOKEN`, LLM endpoints) stay server-side.

---

## 6. Target Hardware

Windows 11 Pro · i9-12900H · 32 GB RAM · RTX 3060 Laptop (6 GB VRAM). faster-whisper auto-uses CUDA with CPU/int8 fallback; the summary LLM runs on the host (LM Studio / Ollama) reachable from Docker via `host.docker.internal`.
