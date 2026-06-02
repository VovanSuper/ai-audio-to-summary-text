# Architecture

## System Overview

AudioScratch2 should be built as a small set of containers with strict responsibilities.

```text
Next.js UI
  - upload screen
  - job status screen
  - transcript viewer
  - summary viewer

FastAPI API
  - validates request envelope
  - streams uploads to storage
  - creates jobs
  - exposes job status and results
  - never runs heavy ML inline

Worker
  - validates media file
  - normalizes audio
  - runs ASR
  - runs diarization
  - aligns speakers to transcript
  - calls the configured local LLM provider for summary
  - persists outputs

PostgreSQL
  - job metadata
  - file metadata
  - transcript segments
  - summaries
  - error records

Redis
  - background job queue
  - delivery signal only; PostgreSQL remains the source of truth for job state, worker lease ownership, attempts, and stale recovery
  - short-lived progress messages

Storage
  - original uploads
  - normalized WAV files
  - optional JSON artifacts
```

## Container Layout

Recommended Docker Compose services:

- `web`: Next.js app.
- `api`: FastAPI app.
- `worker`: Python ML worker.
- `postgres`: PostgreSQL database.
- `redis`: Redis queue.
- `ollama`: optional container if not using host Ollama.
- `minio`: optional object storage for production-like local testing.

For this Windows workstation, use a host local LLM server by default for production scripts. The current `.env.prod` points workers at LM Studio through `SUMMARY_PROVIDER=lmstudio`, `LMSTUDIO_BASE_URL=http://host.docker.internal:1234`, and `LMSTUDIO_MODEL=lmstudio-community/gemma-2-9b-it` (override with whatever model you have loaded). Ollama remains supported by switching `SUMMARY_PROVIDER=ollama` with `OLLAMA_BASE_URL` and `OLLAMA_MODEL`.

Two runtime profiles are available:

```powershell
docker compose --profile python up --build
docker compose --profile typescript up --build
```

A third `dev-tools` profile optionally exposes pgAdmin (5050) and RedisInsight (5540), both bound to `127.0.0.1` only:

```powershell
docker compose --profile python --profile dev-tools up --build
```

All three profiles expose the active API on `localhost:8000`. Run one runtime profile at a time.

Redis intentionally bridges the API and worker profiles through the shared `audio-jobs` list. API services only enqueue or remove job IDs through queue helpers; workers atomically claim queued rows in PostgreSQL before processing. If a worker dies mid-stage, only jobs with stale `heartbeat_at` values older than `JOB_STALE_AFTER_SECONDS` are returned to the queue, which avoids duplicate requeues during normal startup.

NPM scripts:

```powershell
npm run dev:py
npm run dev:ts
npm run prod:py
npm run prod:ts
```

`dev:*` scripts use `.env.example` and mock providers. `prod:py` uses the Python API and Python ML worker with `.env.prod`. `prod:ts` uses the TypeScript API with the Python ML worker because the real ASR/diarization stack is Python-based.

## Backend Responsibilities

The API service owns:

- authentication hook points, even if MVP uses local anonymous sessions
- upload size enforcement
- job creation
- job status reads
- result reads
- database migrations
- request logging

The API service must not:

- run FFmpeg conversion synchronously during upload
- run ASR or LLM calls in an HTTP request
- trust client MIME type
- expose raw storage paths

## Worker Responsibilities

The worker owns the pipeline state machine.

Pipeline states:

- `queued`
- `validating`
- `rejected`
- `normalizing`
- `transcribing`
- `diarizing`
- `aligning`
- `summarizing`
- `completed`
- `failed`
- `cancelled`

Each state transition should write:

- status
- timestamp
- progress percent where meaningful
- machine-readable error code when failed
- human-readable error message

## File Validation

Validation must happen in layers.

1. HTTP request size limit rejects files over 50 MiB before disk persistence when possible.
2. API stream counting rejects uploads that exceed 50 MiB mid-stream.
3. File signature detection rejects mismatched or unknown binary content.
4. `ffprobe` verifies there is at least one audio stream.
5. `ffprobe` extracts duration and rejects anything over 7200 seconds.
6. Codec/container allowlist rejects unsupported inputs.
7. Normalization with FFmpeg proves the file can actually be decoded.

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

## Audio Normalization

Normalize every accepted input before ASR:

```text
input audio -> ffmpeg -> mono 16 kHz WAV
```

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

Recommended MVP ASR engine:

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

Recommended Python diarization engine:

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
5. Validate JSON with Pydantic.
6. Retry once with a repair prompt if JSON is invalid.

## Database Model

The MVP uses a single denormalized `jobs` table. The `transcript_json`, `summary_json`, and `metadata_json` columns are `jsonb` so a future migration can split them into their own tables without breaking the current API contract.

The DDL is defined in `packages/db/schema.sql` and loaded at runtime by both Python and TypeScript services; the same file is the single source of truth.

```text
jobs
  id uuid primary key
  status text not null -- queued, validating, normalizing, transcribing, diarizing, aligning, summarizing, completed, failed, cancelled, rejected
  status_message text
  progress_percent integer
  original_filename text not null
  content_type_reported text
  content_type_detected text
  size_bytes bigint not null
  storage_key text not null -- uploads/{id}.bin
  duration_seconds double precision
  detected_format text
  audio_codec text
  error_code text -- AUDIO_DECODE_FAILED, ASR_FAILED, DIARIZATION_FAILED, ALIGNMENT_FAILED, SUMMARY_FAILED, INTERNAL_ERROR
  error_message text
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
