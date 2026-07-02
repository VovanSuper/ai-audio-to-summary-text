import { audioStreamNames, createStreamEnvelope, streamConsumerGroups } from "@audioscratch/shared/src/contracts";

type RedisStreamMessage = {
  id: string;
  message: Record<string, string>;
};

type RedisStreamRead = Array<{
  name: string;
  messages: RedisStreamMessage[];
}>;

type RedisLike = {
  xAdd(stream: string, id: "*", fields: Record<string, string>): Promise<unknown>;
  xReadGroup(
    group: string,
    consumer: string,
    streams: Array<{ key: string; id: string }>,
    options?: { COUNT?: number; BLOCK?: number }
  ): Promise<unknown>;
  xAck(stream: string, group: string, id: string): Promise<unknown>;
};

export class RedisJobQueue {
  private lastDeliveredId: string | null = null;

  constructor(
    private readonly redis: RedisLike,
    readonly name: string = audioStreamNames.jobs,
    private readonly group: string = streamConsumerGroups.jobs,
    private readonly consumer = "worker-ts"
  ) {}

  async enqueue(jobId: string): Promise<void> {
    const envelope = createStreamEnvelope({
      job_id: jobId,
      stage: "queued",
      attempt: 1,
      idempotency_key: `${jobId}:queued:1`,
      payload: { type: "job.accepted" }
    });
    await this.redis.xAdd(this.name, "*", {
      message_id: envelope.message_id,
      job_id: jobId,
      stage: "queued",
      payload: JSON.stringify(envelope)
    });
  }

  async dequeue(timeoutSeconds: number): Promise<string | null> {
    const read = normalizeStreamRead(await this.redis.xReadGroup(
      this.group,
      this.consumer,
      [{ key: this.name, id: ">" }],
      { COUNT: 1, BLOCK: timeoutSeconds * 1000 }
    ));
    const item = read?.[0]?.messages?.[0];
    if (!item) return null;
    const payload = JSON.parse(item.message.payload);
    this.lastDeliveredId = item.id;
    return String(payload.job_id);
  }

  async remove(jobId: string): Promise<void> {
    void jobId;
    if (!this.lastDeliveredId) return;
    await this.redis.xAck(this.name, this.group, this.lastDeliveredId);
    this.lastDeliveredId = null;
  }
}

function normalizeStreamRead(value: unknown): RedisStreamRead | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((stream) => {
    if (!stream || typeof stream !== "object") return [];
    const record = stream as { name?: unknown; messages?: unknown; key?: unknown };
    if (!Array.isArray(record.messages)) return [];
    return [{
      name: String(record.name ?? record.key ?? ""),
      messages: record.messages.flatMap((message) => {
        if (!message || typeof message !== "object") return [];
        const item = message as { id?: unknown; message?: unknown };
        if (typeof item.id !== "string" || !item.message || typeof item.message !== "object") return [];
        return [{ id: item.id, message: item.message as Record<string, string> }];
      })
    }];
  });
}
