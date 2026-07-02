import {
  audioStreamNames,
  streamConsumerGroups,
  type MediaResultMessage,
  type ModelResultMessage,
  type StreamEnvelope
} from "@audioscratch/shared/src/contracts";
import { RedisStreamsBus, type RedisStreamsLike, type StreamMessageFields } from "@audioscratch/shared/src/streams";
import type { OrchestratorDb, WorkerOrchestrator } from "./orchestrator";
import type { Queryable } from "./job-repository";

export class PostgresOrchestratorDb implements OrchestratorDb {
  constructor(private readonly db: Queryable) {}

  async getJob(jobId: string): Promise<Record<string, any> | null> {
    const result = await this.db.query("select * from jobs where id = $1", [jobId]);
    return result.rows[0] ?? null;
  }

  async applyJobPatch(jobId: string, patch: Record<string, unknown>, idempotencyKey?: string): Promise<boolean> {
    const entries = Object.entries(patch).filter(([key]) => patchColumns.has(key));
    if (entries.length === 0 && !idempotencyKey) return true;

    const values: unknown[] = [jobId];
    if (idempotencyKey) values.push(idempotencyKey);

    const assignments = entries.map(([key, value]) => {
      values.push(serializePatchValue(key, value));
      return `${key} = $${values.length}${jsonColumns.has(key) ? "::jsonb" : ""}`;
    });
    assignments.push("heartbeat_at = now()", "updated_at = now()");
    if (patch.status === "completed" || patch.status === "rejected" || patch.status === "failed" || patch.status === "failed_resumable") {
      assignments.push("worker_id = null");
    }
    if (idempotencyKey) {
      assignments.push("processed_idempotency_keys = array_append(processed_idempotency_keys, $2)");
    }

    const conditions = ["id = $1", "status <> 'cancelled'"];
    if (idempotencyKey) conditions.push("not ($2 = any(processed_idempotency_keys))");
    const result = await this.db.query(
      `update jobs set ${assignments.join(", ")} where ${conditions.join(" and ")} returning id`,
      values
    );
    return (result.rowCount ?? result.rows.length) > 0;
  }
}

const patchColumns = new Set([
  "status",
  "status_message",
  "progress_percent",
  "attempt_count",
  "media_kind",
  "detected_format",
  "audio_codec",
  "duration_seconds",
  "normalized_storage_key",
  "error_code",
  "error_message",
  "error_transient",
  "resume_stage",
  "asr_json",
  "diarization_json",
  "transcript_json",
  "summary_json",
  "completed_at"
]);

const jsonColumns = new Set(["asr_json", "diarization_json", "transcript_json", "summary_json"]);

function serializePatchValue(key: string, value: unknown): unknown {
  return jsonColumns.has(key) ? JSON.stringify(value ?? null) : value;
}

type RedisStreamMessage = {
  id: string;
  message: StreamMessageFields;
};

type RedisStreamRead = Array<{
  name: string;
  messages: RedisStreamMessage[];
}>;

export type WorkerRuntimeRedis = RedisStreamsLike & {
  xReadGroup(
    group: string,
    consumer: string,
    streams: Array<{ key: string; id: string }>,
    options?: { COUNT?: number; BLOCK?: number }
  ): Promise<unknown>;
};

export type ReadWorkerMessageOptions = {
  consumer: string;
  orchestrator: WorkerOrchestrator;
  blockMs?: number;
};

export async function readAndHandleWorkerMessage(
  redis: WorkerRuntimeRedis,
  options: ReadWorkerMessageOptions
): Promise<boolean> {
  const streams = [
    { stream: audioStreamNames.jobs, group: streamConsumerGroups.jobs },
    { stream: audioStreamNames.mediaResults, group: streamConsumerGroups.mediaResults },
    { stream: audioStreamNames.modelResults, group: streamConsumerGroups.modelResults }
  ];
  const blockMs = Math.max(1, Math.floor((options.blockMs ?? 5000) / streams.length));
  for (const spec of streams) {
    const read = normalizeStreamRead(await redis.xReadGroup(
      spec.group,
      options.consumer,
      [{ key: spec.stream, id: ">" }],
      { COUNT: 1, BLOCK: blockMs }
    ));
    const item = read?.flatMap((stream) => stream.messages.map((message) => ({ stream: stream.name, message })))[0];
    if (!item) continue;

    const stream = item.stream || spec.stream;
    const bus = new RedisStreamsBus(redis);
    await bus.handleMessage({
      stream,
      group: groupForStream(stream),
      id: item.message.id,
      fields: item.message.message,
      handler: (message) => dispatch(message, stream, options.orchestrator)
    });
    return true;
  }
  return false;
}

async function dispatch(
  message: StreamEnvelope<unknown>,
  stream: string,
  orchestrator: WorkerOrchestrator
): Promise<void> {
  if (stream === audioStreamNames.jobs) {
    await orchestrator.handleJobAccepted(message as StreamEnvelope<{ type: string }>);
    return;
  }
  if (stream === audioStreamNames.mediaResults) {
    await orchestrator.handleMediaResult(message as StreamEnvelope<MediaResultMessage>);
    return;
  }
  if (stream === audioStreamNames.modelResults) {
    await orchestrator.handleModelResult(message as StreamEnvelope<ModelResultMessage>);
    return;
  }
  throw new Error(`UNSUPPORTED_WORKER_STREAM:${stream}`);
}

function groupForStream(stream: string): string {
  if (stream === audioStreamNames.jobs) return streamConsumerGroups.jobs;
  if (stream === audioStreamNames.mediaResults) return streamConsumerGroups.mediaResults;
  if (stream === audioStreamNames.modelResults) return streamConsumerGroups.modelResults;
  throw new Error(`UNSUPPORTED_WORKER_STREAM:${stream}`);
}

function normalizeStreamRead(value: unknown): RedisStreamRead | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((stream) => {
    if (!stream || typeof stream !== "object") return [];
    const record = stream as { name?: unknown; key?: unknown; messages?: unknown };
    if (!Array.isArray(record.messages)) return [];
    return [{
      name: String(record.name ?? record.key ?? ""),
      messages: record.messages.flatMap((message) => {
        if (!message || typeof message !== "object") return [];
        const item = message as { id?: unknown; message?: unknown };
        if (typeof item.id !== "string" || !item.message || typeof item.message !== "object") return [];
        return [{ id: item.id, message: item.message as StreamMessageFields }];
      })
    }];
  });
}
