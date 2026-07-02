# T09 Media Normalization Design

## Goal

Implement the Day 05 T09 media slice: configure media limits from environment, enforce size/duration/type limits in `media-ts`, and normalize accepted input to mono 16 kHz WAV through bounded FFmpeg subprocess calls.

## Scope

This task adds reusable media primitives only. It does not add the Redis stream consume loop, orchestrator dispatch, or production storage lifecycle. Those remain T11. It also does not add per-role or admin-editable media policies; the MVP policy comes from environment variables.

## Design

Extend the shared `MediaPolicy` contract with `max_size_bytes`. Keep `allowed_kinds`, `max_duration_seconds`, and `target_audio` as the existing policy fields. `services/media-ts` will expose `mediaPolicyFromEnv(env)` to produce a policy from:

- `MEDIA_ALLOWED_KINDS`, comma-separated, defaulting to the shared default.
- `MEDIA_MAX_SIZE_BYTES`, falling back to `MAX_UPLOAD_BYTES`, defaulting to 50 MiB.
- `MEDIA_MAX_DURATION_SECONDS`, falling back to `MAX_AUDIO_SECONDS`, defaulting to 7200.
- `MEDIA_TARGET_SAMPLE_RATE_HZ`, defaulting to 16000.
- `MEDIA_TARGET_CHANNELS`, defaulting to 1.

`validateMedia()` will stat the internal storage path before `ffprobe` and reject files larger than `policy.max_size_bytes` with `FILE_TOO_LARGE`. Signature, probe, and duration validation keep the T08 behavior.

Add FFmpeg normalization primitives in `media-ts`:

- `normalizeAudio(inputPath, outputPath, probe, policy, runner?)` runs FFmpeg with argument arrays, `-vn`, target channels, target sample rate, `-f wav`, and a timeout of `min(1800, max(120, duration_seconds * 2)) * 1000`.
- `LocalWavExtractor` implements the existing `WavExtractor` interface by resolving storage keys under a configured `storageRoot`, writing to `normalized/{jobId}.wav`, and returning that normalized storage key.

## Error Codes

T09 adds `FILE_TOO_LARGE` to media validation failures. Existing codes remain unchanged: `UNSUPPORTED_MEDIA_TYPE`, `NOT_AUDIO`, `AUDIO_DURATION_TOO_LONG`, and `MEDIA_PROBE_FAILED`.

## Testing

Add focused tests for:

- env parsing, defaults, fallback env names, and invalid value fallback.
- file-size rejection before probing.
- FFmpeg argument arrays and duration-based timeout.
- `LocalWavExtractor` returns the normalized storage key and uses paths under `storageRoot`.

## Security And Operations

All subprocess calls use argument arrays and bounded buffers/timeouts. Public filenames are not used; normalization receives internal storage keys and resolves them under `storageRoot`.
