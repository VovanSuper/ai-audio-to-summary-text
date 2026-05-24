from datetime import UTC, datetime
from uuid import UUID

from app.main import job_created_payload, error_response, safe_display_filename


def test_error_response_uses_shared_shape():
    response = error_response("FILE_TOO_LARGE", "Audio file must be 50 MiB or smaller.", 413)

    assert response.status_code == 413
    assert response.body


def test_safe_display_filename_removes_untrusted_path_parts():
    assert safe_display_filename(r"C:\Users\name\meeting.mp3") == "meeting.mp3"
    assert safe_display_filename("../meeting.mp3") == "meeting.mp3"


def test_job_created_payload_matches_upload_contract():
    payload = job_created_payload(UUID("11111111-1111-1111-1111-111111111111"), datetime(2026, 5, 22, tzinfo=UTC))

    assert payload == {
        "job_id": "11111111-1111-1111-1111-111111111111",
        "status": "queued",
        "created_at": "2026-05-22T00:00:00+00:00",
        "links": {
            "status": "/v1/audio-jobs/11111111-1111-1111-1111-111111111111",
            "result": "/v1/audio-jobs/11111111-1111-1111-1111-111111111111/result",
        },
    }


def test_job_created_payload_can_expose_current_status_for_resume():
    payload = job_created_payload(
        UUID("11111111-1111-1111-1111-111111111111"),
        datetime(2026, 5, 22, tzinfo=UTC),
        "transcribing",
    )

    assert payload["status"] == "transcribing"
