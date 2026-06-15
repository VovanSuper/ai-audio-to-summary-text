# API Design

## Base URL

Local development:

```text
API (Fastify / TypeScript): http://localhost:8000
```

The Next.js app should call the API through an environment variable:

```text
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
```

Production MVP:

```text
Portal future: https://portal.corp.site/audio or https://portal.corp.site/apps/audio
Auth issuer:   https://auth.corp.site/realms/<realm>
API:           deployment-specific internal or public URL behind the portal/reverse proxy
```

## Authentication And Authorization

Production `/v1/*` routes require:

```http
Authorization: Bearer <keycloak-access-token>
```

`/healthz` remains unauthenticated. All other API routes validate Keycloak bearer tokens directly against `https://auth.corp.site/realms/<realm>` and reject missing, expired, malformed, or wrong-audience tokens.

Authorization rules:

- Normal users can create jobs and read/cancel/delete only jobs whose `owner_subject` matches the authenticated Keycloak `sub`.
- Users with the `audioscratch-admin` role can list and inspect all jobs.
- Admin list/status responses may include initiator fields: subject, username, email, and display name.
- Normal user responses must not expose other users' initiator metadata.
- Future `angie` / `oauth2-proxy` support should map trusted proxy headers into the same internal principal model, but direct bearer-token validation is the MVP default.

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
retrying
completed
failed
failed_resumable
cancelled
```

`rejected` means the upload failed validation and no model work should run.

`retrying` means a transient (resource) failure is awaiting an automatic retry with backoff; already-computed stages are reused.

`failed` means an accepted job failed during processing (permanent, after classification/retries).

`failed_resumable` means a transient failure exhausted automatic retries. The job stores `resume_stage`, and an admin can re-trigger it via `POST /v1/audio-jobs/{id}/resume`.

## POST /v1/audio-jobs

Create a processing job by uploading one audio file.

Request:

```text
multipart/form-data
file: binary
```

Validation:

- require authenticated principal
- reject missing file
- reject files over 50 MiB (rejected pre-stream by `Content-Length` and again at streaming time)
- reject unsupported media after inspection
- reject duration over `MAX_AUDIO_SECONDS` (default 7200 seconds)
- accept only one file per request
- if the database insert fails, the uploaded file is removed before returning `500 DB_ERROR`
- if the queue enqueue fails, both the database row and the uploaded file are removed before returning `503 QUEUE_ERROR`
- store the authenticated Keycloak subject, issuer, username, email, and display name on the job row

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

## GET /v1/me

Return the authenticated principal used by the dashboard.

Response:

```json
{
  "subject": "keycloak-subject",
  "issuer": "https://auth.corp.site/realms/<realm>",
  "username": "ivan.petrov",
  "email": "ivan.petrov@example.com",
  "display_name": "Ivan Petrov",
  "roles": ["audioscratch-user"],
  "is_admin": false
}
```

## GET /v1/audio-jobs

List jobs for the dashboard.

Query parameters:

```text
status=queued|validating|normalizing|transcribing|diarizing|aligning|summarizing|retrying|completed|failed|failed_resumable|cancelled|rejected
limit=50
cursor=<opaque-created-at-and-id-cursor>
scope=mine|all
```

Normal users always receive `scope=mine`, even if they request `scope=all`. Admins may request `scope=all`.

Response:

```json
{
  "items": [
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
        "duration_seconds": 3582.4
      },
      "owner": {
        "subject": "keycloak-subject",
        "username": "ivan.petrov",
        "email": "ivan.petrov@example.com",
        "display_name": "Ivan Petrov"
      },
      "created_at": "2026-04-24T12:00:00Z",
      "updated_at": "2026-04-24T12:04:30Z",
      "completed_at": null,
      "links": {
        "status": "/v1/audio-jobs/0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7",
        "result": "/v1/audio-jobs/0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7/result"
      },
      "error": null
    }
  ],
  "next_cursor": null
}
```

For normal users, `owner` may be omitted or reduced to the current user's display data. For admins, `owner` is included for every row.

## GET /v1/audio-jobs/{job_id}

Fetch job status.

Normal users receive `404 JOB_NOT_FOUND` for jobs they do not own. Admins can fetch any job and may receive owner metadata.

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
Return `404 JOB_NOT_FOUND` if the job does not exist or the authenticated user is not allowed to see it.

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
    "control_runtime": "typescript",
    "model_runtime": "python",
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

Normal users can cancel/delete only their own jobs. Admins can cancel/delete any job. The production MVP should preserve completed job rows and DB results unless an explicit delete is requested; retention cleanup should remove audio artifacts without deleting durable results.

Response:

```json
{
  "job_id": "0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7",
  "status": "cancelled"
}
```

## POST /v1/audio-jobs/{job_id}/resume

Re-trigger a `failed_resumable` job from its stored `resume_stage`. **Admin-only** (`audioscratch-admin`).

- Returns `409 JOB_NOT_RESUMABLE` if the job is not in `failed_resumable`.
- Resets the retry counter, `XADD`s the job to the correct task stream (`audio.media.tasks` or `audio.model.tasks`) for `resume_stage`, and reuses already-computed stages (`normalized_key`, `asr_json`).

Response `202 Accepted`:

```json
{
  "job_id": "0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7",
  "status": "queued",
  "resumed_from": "diarizing"
}
```

## GET /v1/events

List operational events/warnings for the dashboard, and stream live updates.

Query parameters:

```text
scope=mine|all         # 'all' honored only for audioscratch-admin
severity=info|warning|error
job_id=<uuid>          # optional filter
limit=50
cursor=<opaque>
```

Normal users see only events for their own jobs. Admins see all events, including system-wide warnings (`job_id: null`). Durable events are stored in PostgreSQL and mirrored to the `audio.events` stream; optional live wakeups use `audio.events.notify` (SSE/WebSocket). This REST endpoint returns the persisted history.

Response:

```json
{
  "items": [
    {
      "id": "1f0b...",
      "job_id": "0f3b72a1-44a6-4a9c-9f79-8c5c1f6f70a7",
      "severity": "warning",
      "code": "ML_RESOURCE_PRESSURE",
      "message": "Transcribing retried after an out-of-memory error (attempt 2/3).",
      "created_at": "2026-04-24T12:05:11Z"
    }
  ],
  "next_cursor": null
}
```

The job status response (`GET /v1/audio-jobs/{job_id}`) additionally includes `resume_stage` and `attempt_count` when a job has been retried or parked as `failed_resumable`.

## Error Codes

```text
FILE_MISSING                  — request had no file part
UNAUTHENTICATED               — missing, invalid, expired, or wrong-audience bearer token
FORBIDDEN                     — token is valid but does not authorize the requested job/scope
FILE_TOO_LARGE                — upload exceeded MAX_UPLOAD_BYTES
RATE_LIMITED                  — too many uploads; tune UPLOAD_RATE_LIMIT_MAX / UPLOAD_RATE_LIMIT_WINDOW_SECONDS
DB_ERROR                      — internal database failure
QUEUE_ERROR                   — Redis XADD failed; the DB row and uploaded file are cleaned up
UNSUPPORTED_MEDIA_TYPE        — file header / codec did not match the MediaPolicy allowlist
NOT_AUDIO                     — ffprobe found no audio stream
AUDIO_DURATION_TOO_LONG       — duration exceeded the MediaPolicy maximum
AUDIO_DECODE_FAILED           — validating/normalizing stage rejected the file (e.g. ffmpeg error)
ASR_FAILED                    — transcribing stage failure
DIARIZATION_FAILED            — diarizing stage failure
ALIGNMENT_FAILED              — aligning stage failure
SUMMARY_FAILED                — summarizing stage failure
JOB_NOT_FOUND                 — job id (or latest active) is unknown
JOB_NOT_COMPLETE              — result endpoint hit before completion (409)
JOB_NOT_RESUMABLE             — resume hit a job not in failed_resumable (409)
JOB_STATE_CHANGED             — cancel lost the race against the worker
JOB_NOT_CANCELLABLE           — DELETE hit a non-cancellable, non-terminal status
INTERNAL_ERROR                — fallback for unclassified errors
```

## Rate Limits

POST `/v1/audio-jobs` is rate-limited per authenticated principal:

- Default: **5 uploads per 60 seconds**, returning `429 RATE_LIMITED` once exceeded.
- Override: `UPLOAD_RATE_LIMIT_MAX` (default 5) and `UPLOAD_RATE_LIMIT_WINDOW_SECONDS` (default 60).
- The 429 response includes a `Retry-After` header and `details.retry_after_seconds`.
- Backed by Redis and keyed by principal so the limit is fair across users and consistent across API replicas. A per-user concurrent/queued-job cap additionally prevents one user from filling the bus.
