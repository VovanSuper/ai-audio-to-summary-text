# Local Tooling And Model Plan

## Detected Local Tools

Commands inspected on 2026-04-24:

```text
ollama list
ollama show qwen3.5:4b
nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader
docker --version
docker compose version
node --version
npm.cmd --version
python --version
ffmpeg -version
git --version
```

Detected:

```text
GPU: NVIDIA GeForce RTX 3060 Laptop GPU, 6144 MiB VRAM, driver 595.79
Docker: Docker version 29.4.0
Docker Compose: v5.1.1
Node: v25.9.0
npm: 11.12.1 through npm.cmd
Python: 3.14.4
FFmpeg: N-123978-g3b19a61837-20260416
Git: 2.54.0.windows.1
Ollama: C:\Users\vovan\AppData\Local\Programs\Ollama\ollama.exe
FFmpeg: C:\ffmpeg\bin\ffmpeg.exe
Docker: C:\Program Files\Docker\Docker\resources\bin\docker.exe
Node: C:\Program Files\nodejs\node.exe
Git: C:\Program Files\Git\cmd\git.exe
```

Missing or blocked:

```text
pnpm: not installed
corepack: not found
gh: not installed
npm.ps1: blocked by PowerShell execution policy
```

Use `npm.cmd` from PowerShell until execution policy or shell choice is changed.

## Installed Ollama Model

```text
name: qwen3.5:4b
architecture: qwen35
parameters: 4.7B
context length: 32768
embedding length: 2560
quantization: Q4_K_M
size: 8 GB loaded
capabilities: completion, tools, thinking
license: Apache 2.0
```

## LLM Recommendation

Use `qwen3.5:4b` first on this workstation. The larger installed Qwen models need more available system memory than the current host can provide while Docker, ASR, and diarization are running. `qwen3.5:4b` loads successfully through host Ollama and is fast enough for the MVP summary path.

Expected tradeoff:

- quality: acceptable for concise meeting/audio summaries
- latency: practical on the RTX 3060 6 GB VRAM plus CPU split
- memory: fits the active Docker plus ML worker setup more reliably than 27B/35B models

Recommended LM Studio config:

```text
SUMMARY_PROVIDER=lmstudio
LMSTUDIO_BASE_URL=http://host.docker.internal:1234
LMSTUDIO_MODEL=google/gemma-4-e4b
SUMMARY_TIMEOUT_SECONDS=600
SUMMARY_NUM_PREDICT=900
SUMMARY_TEMPERATURE=0.1
SUMMARY_RESPONSE_FORMAT=
```

LM Studio exposes an OpenAI-compatible `/v1/chat/completions` endpoint. Verify the loaded model with `lms ps` and keep the local server running while Docker workers process jobs.

Docker containers cannot connect to an LM Studio server bound only to `127.0.0.1`. Start it with:

```powershell
lms server start --port 1234 --bind 0.0.0.0
```

Recommended Ollama config:

```text
SUMMARY_PROVIDER=ollama
OLLAMA_HOST=0.0.0.0:11434
OLLAMA_BASE_URL=http://host.docker.internal:11434
OLLAMA_MODEL=qwen3.5:4b
SUMMARY_TIMEOUT_SECONDS=600
SUMMARY_NUM_PREDICT=2000
SUMMARY_TEMPERATURE=0.1
```

`OLLAMA_HOST` is a host-side Ollama setting. Without it, Ollama may listen only on `127.0.0.1:11434`; Docker containers then resolve `host.docker.internal` correctly but receive connection refused from port 11434.

For other OpenAI-compatible servers, use `SUMMARY_PROVIDER=openai-compatible`, `OPENAI_COMPAT_BASE_URL`, and `OPENAI_COMPAT_MODEL`. `LLM_BASE_URL` and `LLM_MODEL` remain generic fallbacks only. The LM Studio adapter defaults to `response_format=json_schema` with a bounded summary schema; set `SUMMARY_RESPONSE_FORMAT=text` only when you need to bypass structured output for a server that does not support schemas.

For Qwen thinking models, the worker sends `/no_think`, `think: false`, and `num_predict` to keep JSON summaries bounded. Benchmark larger models later only after confirming available RAM headroom with the full Docker stack running.

## ASR Model Recommendation

Start with faster-whisper and CTranslate2.

Recommended first benchmark:

```text
deepdml/faster-whisper-large-v3-turbo-ct2
```

Alternative:

```text
Systran/faster-whisper-large-v3
```

Low-memory fallback:

```text
faster-whisper medium or small
```

Initial CUDA settings for RTX 3060 6 GB:

```text
ASR_PROVIDER=faster-whisper
ASR_DEVICE=auto
ASR_COMPUTE_TYPE=default
ASR_BEAM_SIZE=5
ASR_VAD_FILTER=true
```

If CUDA memory fails:

```text
ASR_DEVICE=cpu
ASR_COMPUTE_TYPE=int8
ASR_MODEL=medium
```

## Diarization Recommendation

Use:

```text
pyannote/speaker-diarization-community-1
```

Required environment:

```text
DIARIZATION_PROVIDER=pyannote
DIARIZATION_MODEL=pyannote/speaker-diarization-community-1
DIARIZATION_DEVICE=auto
DIARIZATION_MIN_SPEAKERS=2
DIARIZATION_MAX_SPEAKERS=8
DIARIZATION_ALIGNMENT_TOLERANCE_SECONDS=0.3
HF_TOKEN=<token with accepted pyannote model terms>
```

The checked-in `.env.prod` enables `DIARIZATION_PROVIDER=pyannote` but keeps `HF_TOKEN` blank so secrets are not stored in the repository. Provide `HF_TOKEN` from the shell, or make a local-only edit before running production jobs. For quick token-free smoke tests, temporarily set `DIARIZATION_PROVIDER=mock`.

If CUDA memory is unstable, run diarization on CPU:

```text
DIARIZATION_DEVICE=cpu
```

## Runtime Scripts

Development scripts use mock providers:

```powershell
npm run dev:py
npm run dev:ts
```

Production scripts use `.env.prod`:

```powershell
npm run prod:py
npm run prod:ts
```

`prod:py` runs the Python API and Python worker. `prod:ts` runs the TypeScript API and Python worker, so the API implementation can be compared while both production paths use the same real faster-whisper, pyannote, FFmpeg, and selected local LLM processing stack.

## Docker GPU Notes

For the first implementation, prefer host Ollama and worker CPU/GPU configuration inside Docker only after Docker Desktop GPU pass-through is confirmed.

Pragmatic local order:

1. Run API, worker, Redis, Postgres, and web in Docker.
2. Call host Ollama from worker with `host.docker.internal`.
3. Run faster-whisper in the worker container on CPU first to validate the pipeline.
4. Enable GPU pass-through for the worker.
5. Benchmark ASR models and batch sizes.

## Benchmark Script Goals

Add a local script later:

```text
scripts/benchmark_audio_pipeline.py
```

It should measure:

- audio duration
- normalization time
- ASR time
- diarization time
- summarization time
- peak memory if practical
- real-time factor: processing_seconds / audio_duration_seconds

Use 3 fixtures:

- 1 minute
- 10 minutes
- 60 minutes
