# Local Tooling And Model Plan

## Detected Local Tools

Commands inspected on 2026-04-24:

```text
ollama list
ollama show qwen3.5:35b-a3b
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
name: qwen3.5:35b-a3b
architecture: qwen35moe
parameters: 36.0B
context length: 262144
embedding length: 2048
quantization: Q4_K_M
size: 23 GB
capabilities: completion, vision, tools, thinking
license: Apache 2.0
```

## LLM Recommendation

Use `qwen3.5:35b-a3b` first for summary quality because it is installed and has a large context window. For a 2 hour transcript, context size is useful, especially when speaker turns and structured output instructions are included.

Expected tradeoff:

- quality: strong
- latency: likely slower on this machine because the model is much larger than 6 GB VRAM
- memory: should fit in 32 GB RAM, but avoid running several model-heavy processes at once

Recommended MVP config:

```text
OLLAMA_BASE_URL=http://host.docker.internal:11434
OLLAMA_SUMMARY_MODEL=qwen3.5:35b-a3b
SUMMARY_TIMEOUT_SECONDS=600
SUMMARY_TEMPERATURE=0.2
SUMMARY_TOP_P=0.9
```

Benchmark before adding another model. If summaries are too slow, add a smaller summarization model through Ollama and make the model configurable. Keep `qwen3.5:35b-a3b` as the quality profile.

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
ASR_DEVICE=cuda
ASR_COMPUTE_TYPE=int8_float16
ASR_BATCH_SIZE=4
ASR_BEAM_SIZE=5
ASR_VAD_FILTER=true
ASR_WORD_TIMESTAMPS=true
```

If CUDA memory fails:

```text
ASR_BATCH_SIZE=1
ASR_COMPUTE_TYPE=int8
ASR_MODEL=medium
```

## Diarization Recommendation

Use:

```text
pyannote/speaker-diarization-3.1
```

Required environment:

```text
HF_TOKEN=<token with accepted pyannote model terms>
DIARIZATION_ENABLED=true
DIARIZATION_DEVICE=cuda
```

If CUDA memory is unstable, run diarization on CPU:

```text
DIARIZATION_DEVICE=cpu
```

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

