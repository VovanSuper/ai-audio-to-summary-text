type RedisLike = {
  lPush(name: string, value: string): Promise<unknown>;
  brPop(name: string, timeout: number): Promise<{ key: string; element: string } | null>;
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

  async dequeue(timeoutSeconds: number): Promise<string | null> {
    const item = await this.redis.brPop(this.name, timeoutSeconds);
    return item?.element ?? null;
  }

  async remove(jobId: string): Promise<void> {
    await this.redis.lRem(this.name, 0, jobId);
  }
}
