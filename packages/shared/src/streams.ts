import type { PipelineStage, StreamEnvelope } from "./contracts.js";

export type RedisStreamsLike = {
  xAdd(stream: string, id: "*", fields: Record<string, string>): Promise<string>;
  xAck(stream: string, group: string, id: string): Promise<number>;
};

export type StreamMessageFields = {
  payload: string;
  [key: string]: string;
};

export type HandleMessageOptions<TPayload> = {
  stream: string;
  group: string;
  id: string;
  fields: StreamMessageFields;
  deliveries?: number;
  maxDeliveries?: number;
  handler: (message: StreamEnvelope<TPayload>) => Promise<void>;
};

export type DeadLetterPayload = {
  original_stream: string;
  original_id: string;
  error_message: string;
  payload: unknown;
};

export class RedisStreamsBus {
  constructor(private readonly redis: RedisStreamsLike) {}

  async publish<TPayload>(stream: string, envelope: StreamEnvelope<TPayload>): Promise<string> {
    return this.redis.xAdd(stream, "*", {
      message_id: envelope.message_id,
      job_id: envelope.job_id,
      stage: envelope.stage,
      payload: JSON.stringify(envelope)
    });
  }

  parse<TPayload>(fields: StreamMessageFields): StreamEnvelope<TPayload> {
    const parsed = JSON.parse(fields.payload) as Partial<StreamEnvelope<TPayload>>;
    if (!parsed.schema_version || !parsed.message_id || !parsed.job_id || !parsed.stage || !parsed.idempotency_key) {
      throw new Error("INVALID_STREAM_ENVELOPE");
    }
    return parsed as StreamEnvelope<TPayload>;
  }

  async handleMessage<TPayload>(options: HandleMessageOptions<TPayload>): Promise<void> {
    const message = this.parse<TPayload>(options.fields);
    try {
      await options.handler(message);
      await this.redis.xAck(options.stream, options.group, options.id);
    } catch (err) {
      const deliveries = options.deliveries ?? 1;
      const maxDeliveries = options.maxDeliveries ?? 3;
      if (deliveries >= maxDeliveries) {
        await this.publishDeadLetter(options.stream, options.id, options.fields.payload, err);
        await this.redis.xAck(options.stream, options.group, options.id);
        return;
      }
      throw err;
    }
  }

  async publishDeadLetter(stream: string, id: string, payload: string, err: unknown): Promise<string> {
    const error = err instanceof Error ? err : new Error(String(err));
    const deadLetter: DeadLetterPayload = {
      original_stream: stream,
      original_id: id,
      error_message: error.message,
      payload: JSON.parse(payload)
    };
    return this.redis.xAdd(`${stream}.dlq`, "*", {
      original_stream: stream,
      original_id: id,
      error_message: error.message,
      payload: JSON.stringify(deadLetter)
    });
  }
}

export function streamIdempotencyKey(jobId: string, stage: PipelineStage, attempt: number): string {
  return `${jobId}:${stage}:${attempt}`;
}
