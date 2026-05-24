# Dual Runtime Audio Pipeline Design

## Purpose

AudioScratch2 will ship two interchangeable local backends for the same product contract:

- a Python runtime for the strongest current ASR and diarization ecosystem
- a TypeScript runtime for an all-Node service path and future full TypeScript reimplementation

Both implementations expose the same HTTP API, use the same storage layout, write the same PostgreSQL job schema, and consume the same Redis queue name.

## Architecture

The application runs through Docker Compose with profile-selected runtimes.

```text
browser
  -> Next.js web
  -> api-py or api-ts
  -> postgres + redis + upload volume
  -> worker-py or worker-ts
  -> ffmpeg/ffprobe
  -> optional ASR/diarization adapters
  -> ollama
```

The Python profile is the recommended production-quality ML path. It supports `faster-whisper` and `pyannote.audio` adapters when model dependencies and tokens are configured.

The TypeScript profile is the recommended orchestration and product path. It implements uploads, job lifecycle, validation, normalization, summarization, and transcript/result shaping in TypeScript. ASR and diarization are adapter boundaries because current local diarization remains PyTorch/Python-centered.

## Tooling

- Node.js: official `node:24-bookworm-slim` Docker image.
- Frontend: Next.js `16.2.x`, React `19.2.x`, TypeScript `6.x`.
- TypeScript API: Fastify 5, Zod 4, `pg`.
- TypeScript worker: Node 24, Redis client, FFmpeg subprocess adapters.
- Python API: FastAPI, Pydantic Settings, asyncpg, redis.
- Python worker: redis, asyncpg, FFmpeg subprocess adapters, optional faster-whisper and pyannote.
- Queue: Redis list `audio-jobs` for cross-runtime compatibility.
- Database: PostgreSQL with one denormalized MVP `jobs` table, ready to split into normalized tables later.
- LLM: Ollama container, default model `qwen3.5:4b`, with `qwen3.5:9b` as the quality step-up and `gemma4:e4b` as benchmark alternative.

## API Contract

Both APIs implement:

- `GET /healthz`
- `POST /v1/audio-jobs`
- `GET /v1/audio-jobs/:job_id`
- `GET /v1/audio-jobs/:job_id/result`

The upload endpoint enforces the 50 MiB request limit and stores the original upload under a UUID path. The worker validates the actual media with signatures and `ffprobe`, rejects unsupported or overlong audio, and normalizes valid audio to mono 16 kHz WAV.

## Processing Defaults

Docker development defaults are intentionally runnable without downloading model weights:

- `ASR_PROVIDER=mock`
- `DIARIZATION_PROVIDER=mock`
- `SUMMARY_PROVIDER=mock`

Production/local ML settings:

- Python ASR: `ASR_PROVIDER=faster-whisper`, `ASR_MODEL=deepdml/faster-whisper-large-v3-turbo-ct2`
- Python diarization: `DIARIZATION_PROVIDER=pyannote`, `DIARIZATION_MODEL=pyannote/speaker-diarization-community-1`, `HF_TOKEN=...`
- LLM: `SUMMARY_PROVIDER=ollama`, `LLM_MODEL=qwen3.5:4b`

## Error Handling

Validation and processing failures update the job row with:

- status: `rejected` for invalid uploads, `failed` for processing errors
- error code
- human-readable error message
- updated timestamp

The UI polls the status endpoint and renders the shared error shape.

## TypeScript Reimplementation Notes

The TypeScript path should become the long-term product orchestration path. The hard boundary is local diarization: current best local tooling is still pyannote, so the TS worker keeps diarization behind a provider interface. A later all-TS branch should evaluate:

- Transformers.js/WebGPU for ASR when Whisper-quality Russian transcription is acceptable
- whisper.cpp CLI adapters for fully local ASR from TypeScript
- a small Python diarization sidecar only if strict all-TS diarization quality remains below pyannote
- external diarization services only when local-first is relaxed

LangChain is not part of either MVP path. LangGraph should only be introduced if workflows become branching, human-reviewed, or resumable beyond a simple queue state machine.
