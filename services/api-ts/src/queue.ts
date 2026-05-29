type RedisLike = {
  lPush(name: string, value: string): Promise<unknown>;
  lRem(name: string, count: number, value: string): Promise<unknown>;
};

export class RedisJobQueue {
  constructor(
    private readonly redis: RedisLike,
    readonly name: string
  ) {}

  async enqueue(jobId: string): Promise<void> {
    await this.redis.lPush(this.name, jobId);
  }

  async remove(jobId: string): Promise<void> {
    await this.redis.lRem(this.name, 0, jobId);
  }
}
