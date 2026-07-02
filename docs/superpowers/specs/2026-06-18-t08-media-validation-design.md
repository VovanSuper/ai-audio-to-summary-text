# T08 Media Validation Design

## Goal

Implement the Day 04 T08 media validation slice in `services/media-ts`: reject unsupported, corrupted, no-audio, and over-duration media before model work, with machine-readable error codes and tests.

## Scope

This task covers validation only. It does not wire the Redis stream consume loop, perform FFmpeg normalization, or move the full pipeline off the legacy inline `worker-ts` path. Those belong to T09 and T11.

## Current Context

`services/media-ts/src/media.ts` already owns the media result contract shape and policy checks after a `MediaProbe` exists. `services/worker-ts/src/pipeline-media.ts` already has working primitives for signature sniffing, bounded `ffprobe`, probe validation, and FFmpeg normalization. T08 should move the validation responsibility into `media-ts` without broad refactors.

## Design

Add a focused validation layer in `media-ts`:

- `detectMediaSignature(header: Buffer): string | null` recognizes the accepted container signatures used by the MVP: MP3, WAV, FLAC, OGG, WebM, and MP4/M4A family files.
- `ffprobe(inputPath: string, runner?)` executes `ffprobe` with argument arrays, a 120 second timeout, and a bounded stdout buffer. Tests inject a runner so they do not require a local FFmpeg install.
- `validateProbe(probe, policy)` returns a `MediaProbe` for valid input or a `MediaValidationFailure` with a stable code.
- `validateMedia(inputPath, policy, options?)` combines header sniffing and `ffprobe` into one public validator for future stream handlers.

Machine-readable error codes:

- `UNSUPPORTED_MEDIA_TYPE`: header does not match an allowed container signature.
- `NOT_AUDIO`: `ffprobe` returns no usable audio stream or no positive duration.
- `AUDIO_DURATION_TOO_LONG`: duration exceeds `MediaPolicy.max_duration_seconds`.
- `MEDIA_PROBE_FAILED`: `ffprobe` execution or JSON parsing fails.

## Data Flow

1. Read the first bytes from the uploaded/shared-storage file.
2. Reject immediately if the signature is unknown.
3. Run `ffprobe` using fixed arguments and bounded execution settings.
4. Normalize `ffprobe` output into `MediaProbe`.
5. Let existing `createMediaResult()` apply `MediaPolicy.allowed_kinds` and call the WAV extractor in later T09 work.

## Testing

Add `services/media-ts/test/media-validation.test.ts` with red-green coverage for:

- accepted signatures: ID3/MP3, WAV, FLAC, OGG, WebM, M4A/MP4.
- unsupported signature returns `UNSUPPORTED_MEDIA_TYPE`.
- no audio stream returns `NOT_AUDIO`.
- invalid or zero duration returns `NOT_AUDIO`.
- over-duration returns `AUDIO_DURATION_TOO_LONG`.
- `ffprobe` runner receives the exact command, args, timeout, and max buffer.
- failed runner or invalid JSON maps to `MEDIA_PROBE_FAILED`.
- `validateMedia()` reads a real temp fixture header and returns a valid `MediaProbe` when the injected probe runner succeeds.

## Security And Operations

All subprocess calls must use argument arrays, never shell strings. Validation must not use user filenames as paths; callers pass resolved internal storage paths. Tests should use temporary files and injected runners rather than relying on local media binaries.
