import { audioStreamNames, createStreamEnvelope } from "@audioscratch/shared/src/contracts.js";
import { RedisStreamsBus, type RedisStreamsLike } from "@audioscratch/shared/src/streams.js";

export class RedisJobQueue {
  private readonly bus: RedisStreamsBus;

  constructor(redis: RedisStreamsLike, readonly name: string = audioStreamNames.jobs) {
    this.bus = new RedisStreamsBus(redis);
  }

  async enqueue(jobId: string): Promise<void> {
    await this.bus.publish(this.name, createStreamEnvelope({
      job_id: jobId,
      stage: "queued",
      attempt: 1,
      idempotency_key: `${jobId}:queued:1`,
      payload: { type: "job.accepted" }
    }));
  }

  async remove(jobId: string): Promise<void> {
    void jobId;
  }
}
