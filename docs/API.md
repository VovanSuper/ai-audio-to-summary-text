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
speaker_count_hint: optional integer
language_hint: optional BCP-47 or ISO language code
summary_style: optional enum, default "brief"
```

Validation:

- reject missing file
- reject files over 50 MiB
- reject unsupported media after inspection
- reject duration over 7200 seconds
- accept only one file per request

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
    "asr_model": "faster-whisper-large-v3-turbo",
    "diarization_model": "pyannote/speaker-diarization-3.1",
    "summary_model": "qwen3.5:4b",
    "audio_duration_seconds": 3582.4,
    "processing_seconds": 641.7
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
FILE_MISSING
FILE_TOO_LARGE
UNSUPPORTED_MEDIA_TYPE
NOT_AUDIO
AUDIO_DURATION_TOO_LONG
AUDIO_DECODE_FAILED
JOB_NOT_FOUND
JOB_NOT_COMPLETE
JOB_ALREADY_RUNNING
ASR_FAILED
DIARIZATION_FAILED
SUMMARY_FAILED
INTERNAL_ERROR
```
