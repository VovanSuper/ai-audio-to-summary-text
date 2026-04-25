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
  - calls Ollama for summary
  - persists outputs

PostgreSQL
  - job metadata
  - file metadata
  - transcript segments
  - summaries
  - error records

Redis
  - background job queue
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

For this Windows workstation, start by using host Ollama at `http://host.docker.internal:11434`. Running Ollama inside Docker with GPU access can be added later, but host Ollama is already installed and has the target model.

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

Recommended diarization engine:

- Library: `pyannote.audio`
- Model: `pyannote/speaker-diarization-3.1`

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
3. Group adjacent words with the same speaker into transcript segments.
4. If word timestamps are unavailable, assign each ASR segment to the speaker with maximum segment overlap.
5. Mark low-overlap segments as `UNKNOWN_SPEAKER`.

Store both:

- raw ASR segments
- speaker-aligned transcript segments

This makes debugging diarization errors possible without rerunning ASR.

## LLM Summarization

Use Ollama directly over HTTP.

Default endpoint:

```text
POST http://host.docker.internal:11434/api/chat
```

Default model:

```text
qwen3.5:35b-a3b
```

Why this model:

- It is already installed locally.
- It has a very large context window.
- It is likely strong enough for structured summaries and action extraction.

Hardware caveat:

- The model is 23 GB on disk while the GPU has 6 GB VRAM.
- Expect partial CPU/RAM inference and slower responses.
- Benchmark before promising interactive latency.

Summary prompt strategy:

1. Summarize the full transcript directly if it fits in practical context and latency is acceptable.
2. If transcript is long, chunk by speaker-aware time ranges and summarize chunks first.
3. Merge chunk summaries into the final structured summary.
4. Ask the model to return strict JSON.
5. Validate JSON with Pydantic.
6. Retry once with a repair prompt if JSON is invalid.

## Database Model

Minimum tables:

```text
jobs
  id uuid primary key
  status text
  original_filename text
  content_type_reported text
  content_type_detected text
  size_bytes bigint
  duration_seconds numeric
  created_at timestamptz
  updated_at timestamptz
  completed_at timestamptz
  error_code text
  error_message text

audio_files
  id uuid primary key
  job_id uuid references jobs(id)
  kind text -- original, normalized
  storage_key text
  sha256 text
  size_bytes bigint
  created_at timestamptz

transcript_segments
  id uuid primary key
  job_id uuid references jobs(id)
  speaker_label text
  start_seconds numeric
  end_seconds numeric
  text text
  confidence numeric
  source text -- asr, aligned

summaries
  id uuid primary key
  job_id uuid references jobs(id)
  model text
  prompt_version text
  summary_json jsonb
  created_at timestamptz
```

## Security Boundaries

- Treat uploaded media as hostile input.
- Never use uploaded filenames as filesystem paths.
- Generate storage keys with UUIDs.
- Use subprocess argument arrays for FFmpeg and ffprobe.
- Set process timeouts.
- Keep Hugging Face and Ollama settings server-side.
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

