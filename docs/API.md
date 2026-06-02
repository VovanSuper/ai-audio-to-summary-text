# API Design

## Base URL

Local development:

```text
Python profile: http://localhost:8000
TypeScript profile: http://localhost:8000
```

The Next.js app should call the API through an environment variable:

```text
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
```

## Error Shape

All API errors should use one response shape:

```json
{
  "error": {
    "code": "FILE_TOO_LARGE",
    "message": "Audio file must be 50 MiB or smaller.",
    "details": {
      "max_bytes": 52428800
    }
  }
}
```

## Job States

```text
queued
validating
rejected
normalizing
transcribing
diarizing
aligning
summarizing
completed
failed
cancelled
```

`rejected` means the upload failed validation and no model work should run.

`failed` means an accepted job failed during processing.

## POST /v1/audio-jobs

Create a processing job by uploading one audio file.

Request:

```text
multipart/form-data
file: binary
```

Validation:

- reject missing file
- reject files over 50 MiB (rejected pre-stream by `Content-Length` and again at streaming time)
- reject unsupported media after inspection
- reject duration over `MAX_AUDIO_SECONDS` (default 7200 seconds)
- accept only one file per request
- if the database insert fails, the uploaded file is removed before returning `500 DB_ERROR`
- if the queue enqueue fails, both the database row and the uploaded file are removed before returning `503 QUEUE_ERROR`

Response `202 Accepted`:

```json
{
  "job_id": "0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7",
  "status": "queued",
  "created_at": "2026-04-24T12:00:00Z",
  "links": {
    "status": "/v1/audio-jobs/0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7",
    "result": "/v1/audio-jobs/0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7/result"
  }
}
```

## GET /v1/audio-jobs/{job_id}

Fetch job status.

Response:

```json
{
  "job_id": "0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7",
  "status": "transcribing",
  "progress": {
    "stage": "transcribing",
    "percent": 45,
    "message": "Transcribing normalized audio"
  },
  "file": {
    "original_filename": "meeting.m4a",
    "size_bytes": 18304912,
    "duration_seconds": 3582.4,
    "detected_format": "mov,mp4,m4a,3gp,3g2,mj2",
    "audio_codec": "aac"
  },
  "created_at": "2026-04-24T12:00:00Z",
  "updated_at": "2026-04-24T12:04:30Z",
  "error": null
}
```

## GET /v1/audio-jobs/{job_id}/result

Fetch final transcript and summary.

Return `409 Conflict` if the job is not complete.

Response:

```json
{
  "job_id": "0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7",
  "status": "completed",
  "summary": {
    "title": "Hiring Interview For Backend Role",
    "short_summary": "The conversation covered project experience, system design, and availability...",
    "key_points": [
      "Speaker 1 asked about prior backend architecture experience.",
      "Speaker 2 described work on asynchronous processing pipelines."
    ],
    "decisions": [],
    "action_items": [
      {
        "owner": "Speaker 1",
        "action": "Send follow-up system design exercise",
        "due_date": null
      }
    ],
    "open_questions": [],
    "speaker_notes": [
      {
        "speaker": "Speaker 1",
        "note": "Led the interview and asked technical screening questions."
      },
      {
        "speaker": "Speaker 2",
        "note": "Answered questions and described previous project work."
      }
    ],
    "warnings": []
  },
  "transcript": [
    {
      "speaker": "Speaker 1",
      "start_seconds": 0.2,
      "end_seconds": 4.8,
      "text": "Thanks for joining today. Could you introduce yourself?"
    },
    {
      "speaker": "Speaker 2",
      "start_seconds": 5.1,
      "end_seconds": 18.4,
      "text": "Sure. I am a backend engineer..."
    }
  ],
  "metadata": {
    "runtime": "python",
    "content_type_detected": "m4a",
    "detected_format": "mov,mp4,m4a,3gp,3g2,mj2",
    "audio_codec": "aac",
    "audio_duration_seconds": 3582.4,
    "asr_provider": "faster-whisper",
    "asr_model": "Systran/faster-whisper-large-v3",
    "diarization_provider": "pyannote",
    "diarization_model": "pyannote/speaker-diarization-community-1",
    "diarization_turn_count": 412,
    "diarization_speaker_count": 2,
    "summary_provider": "lmstudio",
    "normalized_storage_key": "normalized/<job_id>.wav"
  }
}
```

## DELETE /v1/audio-jobs/{job_id}

Cancel a queued or running job, or delete a completed job and its stored artifacts.

Response:

```json
{
  "job_id": "0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7",
  "status": "cancelled"
}
```

## Error Codes

```text
FILE_MISSING                  — request had no file part
FILE_TOO_LARGE                — upload exceeded MAX_UPLOAD_BYTES
RATE_LIMITED                  — too many uploads; tune UPLOAD_RATE_LIMIT_MAX / UPLOAD_RATE_LIMIT_WINDOW_SECONDS
DB_ERROR                      — internal database failure (api-py)
QUEUE_ERROR                   — Redis enqueue failed; the DB row and uploaded file are cleaned up
UNSUPPORTED_MEDIA_TYPE        — file header did not match an allowed audio container
NOT_AUDIO                     — ffprobe found no audio stream
AUDIO_DURATION_TOO_LONG       — duration exceeded MAX_AUDIO_SECONDS
AUDIO_DECODE_FAILED           — validating/normalizing stage rejected the file (e.g. ffmpeg error)
ASR_FAILED                    — transcribing stage failure
DIARIZATION_FAILED            — diarizing stage failure
ALIGNMENT_FAILED              — aligning stage failure
SUMMARY_FAILED                — summarizing stage failure
JOB_NOT_FOUND                 — job id (or latest active) is unknown
JOB_NOT_COMPLETE              — result endpoint hit before completion (409)
JOB_STATE_CHANGED             — cancel lost the race against the worker
JOB_NOT_CANCELLABLE           — DELETE hit a non-cancellable, non-terminal status
INTERNAL_ERROR                — fallback for unclassified errors
```

## Rate Limits

POST `/v1/audio-jobs` is rate-limited per process:

- Default: **5 uploads per 60 seconds**, returning `429 RATE_LIMITED` once exceeded.
- Override: `UPLOAD_RATE_LIMIT_MAX` (default 5) and `UPLOAD_RATE_LIMIT_WINDOW_SECONDS` (default 60).
- The 429 response includes a `Retry-After` header and `details.retry_after_seconds`.
- The limiter is in-memory and per-process; for multi-replica deployments replace it with a Redis-backed implementation.
