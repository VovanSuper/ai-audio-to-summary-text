import json


class FakeRedis:
    def __init__(self):
        self.reads = []
        self.added = []
        self.acked = []
        self.groups = []

    def xreadgroup(self, groupname, consumername, streams, count=None, block=None):
        self.last_read = {
            "group": groupname,
            "consumer": consumername,
            "streams": streams,
            "count": count,
            "block": block,
        }
        return self.reads.pop(0) if self.reads else []

    def xadd(self, stream, fields):
        self.added.append((stream, fields))
        return f"{len(self.added)}-0"

    def xack(self, stream, group, message_id):
        self.acked.append((stream, group, message_id))
        return 1

    def xgroup_create(self, name, groupname, id="$", mkstream=False):
        self.groups.append((name, groupname, id, mkstream))
        return True


def envelope(payload, *, job_id="job-1", stage="transcribing", attempt=2):
    return {
        "schema_version": 1,
        "message_id": "message-1",
        "correlation_id": "correlation-1",
        "job_id": job_id,
        "stage": stage,
        "attempt": attempt,
        "created_at": "2026-06-19T00:00:00.000Z",
        "idempotency_key": f"{job_id}:model-task:{attempt}",
        "payload": payload,
    }


def stream_read(stream, message_id, payload):
    return [(stream, [(message_id, {"payload": json.dumps(payload)})])]


def test_read_and_handle_model_task_publishes_result_and_acks():
    from model_sidecar.worker import AUDIO_MODEL_RESULTS, AUDIO_MODEL_TASKS, MODEL_GROUP, read_and_handle_once

    redis = FakeRedis()
    redis.reads.append(stream_read(AUDIO_MODEL_TASKS, "7-0", envelope({
        "type": "model.asr_diarize",
        "normalized_storage_key": "normalized/job-1.wav",
        "asr_model": "mock-asr",
        "diarization_model": "mock-dia",
    })))

    assert read_and_handle_once(redis, consumer="model-1") is True

    assert redis.last_read["group"] == MODEL_GROUP
    assert redis.added[0][0] == AUDIO_MODEL_RESULTS
    published = json.loads(redis.added[0][1]["payload"])
    assert published["job_id"] == "job-1"
    assert published["stage"] == "diarizing"
    assert published["attempt"] == 2
    assert published["idempotency_key"] == "job-1:model-result:2"
    assert published["payload"]["type"] == "model.result"
    assert published["payload"]["status"] == "ok"
    assert published["payload"]["asr_json"]["words"][0]["text"] == "hello"
    assert redis.acked == [(AUDIO_MODEL_TASKS, MODEL_GROUP, "7-0")]


def test_invalid_model_task_publishes_retryable_error_and_acks():
    from model_sidecar.worker import AUDIO_MODEL_RESULTS, AUDIO_MODEL_TASKS, MODEL_GROUP, read_and_handle_once

    redis = FakeRedis()
    redis.reads.append(stream_read(AUDIO_MODEL_TASKS, "8-0", envelope({"type": "model.asr_diarize"})))

    assert read_and_handle_once(redis, consumer="model-1") is True

    published = json.loads(redis.added[0][1]["payload"])
    assert published["payload"] == {
        "type": "model.result",
        "status": "retryable_error",
        "error": {
            "code": "MODEL_TASK_INVALID",
            "message": "normalized_storage_key is required",
            "transient": True,
            "resume_stage": "transcribing",
        },
        "warnings": [],
    }
    assert redis.acked == [(AUDIO_MODEL_TASKS, MODEL_GROUP, "8-0")]


def test_read_and_handle_model_task_returns_false_when_empty():
    from model_sidecar.worker import read_and_handle_once

    assert read_and_handle_once(FakeRedis(), consumer="model-1") is False


def test_ensure_model_group_ignores_existing_group():
    from model_sidecar.worker import AUDIO_MODEL_TASKS, MODEL_GROUP, ensure_model_group

    class BusyGroupRedis(FakeRedis):
        def xgroup_create(self, name, groupname, id="$", mkstream=False):
            raise Exception("BUSYGROUP Consumer Group name already exists")

    ensure_model_group(BusyGroupRedis())
    redis = FakeRedis()
    ensure_model_group(redis)
    assert redis.groups == [(AUDIO_MODEL_TASKS, MODEL_GROUP, "$", True)]
