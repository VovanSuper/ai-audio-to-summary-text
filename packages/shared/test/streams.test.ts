import { describe, expect, test } from "vitest";

import { audioStreamNames, createStreamEnvelope } from "../src/contracts.js";
import { RedisStreamsBus, type RedisStreamsLike } from "../src/streams.js";

class FakeRedisStreams implements RedisStreamsLike {
  added: Array<{ stream: string; fields: Record<string, string> }> = [];
  acked: Array<{ stream: string; group: string; id: string }> = [];

  async xAdd(stream: string, id: "*", fields: Record<string, string>): Promise<string> {
    this.added.push({ stream, fields });
    return id === "*" ? `${this.added.length}-0` : id;
  }

  async xAck(stream: string, group: string, id: string): Promise<number> {
    this.acked.push({ stream, group, id });
    return 1;
  }
}

describe("RedisStreamsBus", () => {
  test("publishes a stream envelope as JSON payload fields", async () => {
    const redis = new FakeRedisStreams();
    const bus = new RedisStreamsBus(redis);
    const envelope = createStreamEnvelope({
      job_id: "job-1",
      stage: "queued",
      attempt: 1,
      idempotency_key: "job-1:queued:1",
      payload: { accepted: true }
    });

    const id = await bus.publish(audioStreamNames.jobs, envelope);

    expect(id).toBe("1-0");
    expect(redis.added[0]).toEqual({
      stream: "audio.jobs",
      fields: {
        message_id: envelope.message_id,
        job_id: "job-1",
        stage: "queued",
        payload: JSON.stringify(envelope)
      }
    });
  });

  test("acks only after a handler succeeds", async () => {
    const redis = new FakeRedisStreams();
    const bus = new RedisStreamsBus(redis);
    const envelope = createStreamEnvelope({
      job_id: "job-1",
      stage: "validating",
      attempt: 1,
      idempotency_key: "job-1:validating:1",
      payload: { type: "media.extract_wav" }
    });

    await bus.handleMessage({
      stream: audioStreamNames.mediaTasks,
      group: "media",
      id: "7-0",
      fields: { payload: JSON.stringify(envelope) },
      handler: async (message) => {
        expect(message.job_id).toBe("job-1");
      }
    });

    expect(redis.acked).toEqual([{ stream: "audio.media.tasks", group: "media", id: "7-0" }]);
  });

  test("does not ack when a handler fails below the delivery cap", async () => {
    const redis = new FakeRedisStreams();
    const bus = new RedisStreamsBus(redis);
    const envelope = createStreamEnvelope({
      job_id: "job-1",
      stage: "validating",
      attempt: 1,
      idempotency_key: "job-1:validating:1",
      payload: { type: "media.extract_wav" }
    });

    await expect(bus.handleMessage({
      stream: audioStreamNames.mediaTasks,
      group: "media",
      id: "7-0",
      fields: { payload: JSON.stringify(envelope) },
      deliveries: 1,
      maxDeliveries: 3,
      handler: async () => {
        throw new Error("ffmpeg unavailable");
      }
    })).rejects.toThrow("ffmpeg unavailable");

    expect(redis.acked).toEqual([]);
    expect(redis.added).toEqual([]);
  });

  test("publishes to DLQ and acks when delivery cap is exceeded", async () => {
    const redis = new FakeRedisStreams();
    const bus = new RedisStreamsBus(redis);
    const envelope = createStreamEnvelope({
      job_id: "job-1",
      stage: "validating",
      attempt: 1,
      idempotency_key: "job-1:validating:1",
      payload: { type: "media.extract_wav" }
    });

    await bus.handleMessage({
      stream: audioStreamNames.mediaTasks,
      group: "media",
      id: "7-0",
      fields: { payload: JSON.stringify(envelope) },
      deliveries: 3,
      maxDeliveries: 3,
      handler: async () => {
        throw new Error("poison message");
      }
    });

    expect(redis.added[0].stream).toBe("audio.media.tasks.dlq");
    expect(JSON.parse(redis.added[0].fields.payload)).toEqual(expect.objectContaining({
      original_stream: "audio.media.tasks",
      original_id: "7-0",
      error_message: "poison message"
    }));
    expect(redis.acked).toEqual([{ stream: "audio.media.tasks", group: "media", id: "7-0" }]);
  });
});
