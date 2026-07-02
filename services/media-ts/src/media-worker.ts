import {
  audioStreamNames,
  createStreamEnvelope,
  streamConsumerGroups,
  type MediaPolicy,
  type MediaResultMessage,
  type MediaTaskMessage,
  type StreamEnvelope
} from "@audioscratch/shared/src/contracts";
import { RedisStreamsBus, type RedisStreamsLike, type StreamMessageFields } from "@audioscratch/shared/src/streams";
import {
  createMediaResult,
  LocalWavExtractor,
  resolveStoragePath,
  validateMedia,
  type MediaValidationFailure,
  type MediaValidationResult,
  type WavExtractor
} from "./media";

export type MediaResultPublisher = {
  publish(stream: string, message: StreamEnvelope<MediaResultMessage>): Promise<unknown>;
};

export type MediaValidator = (inputPath: string, policy: MediaPolicy) => Promise<MediaValidationResult>;

export type HandleMediaTaskOptions = {
  storageRoot: string;
  publisher: MediaResultPublisher;
  validate?: MediaValidator;
  extractor?: WavExtractor;
};

export async function handleMediaTask(
  message: StreamEnvelope<MediaTaskMessage>,
  options: HandleMediaTaskOptions
): Promise<void> {
  const task = message.payload;
  if (task.type !== "media.extract_wav") throw new Error("UNSUPPORTED_MEDIA_TASK");

  const inputPath = resolveStoragePath(options.storageRoot, task.input_storage_key);
  const validation = await (options.validate ?? validateMedia)(inputPath, task.policy);
  const result = validation.ok
    ? await createMediaResult({
      jobId: message.job_id,
      inputStorageKey: task.input_storage_key,
      probe: validation.probe,
      policy: task.policy,
      extractor: options.extractor ?? new LocalWavExtractor(options.storageRoot, task.policy)
    })
    : rejected(validation.error);

  await options.publisher.publish(audioStreamNames.mediaResults, createStreamEnvelope({
    job_id: message.job_id,
    stage: result.status === "ok" ? "normalizing" : "validating",
    attempt: message.attempt,
    idempotency_key: `${message.job_id}:media-result:${message.attempt}`,
    correlation_id: message.correlation_id,
    payload: result
  }));
}

function rejected(error: MediaValidationFailure): MediaResultMessage {
  return {
    type: "media.result",
    status: "rejected",
    error: { code: error.code, message: error.message, transient: false, resume_stage: "validating" },
    warnings: []
  };
}

type RedisStreamMessage = {
  id: string;
  message: StreamMessageFields;
};

type RedisStreamRead = Array<{
  name: string;
  messages: RedisStreamMessage[];
}>;

export type MediaWorkerRedis = RedisStreamsLike & {
  xReadGroup(
    group: string,
    consumer: string,
    streams: Array<{ key: string; id: string }>,
    options?: { COUNT?: number; BLOCK?: number }
  ): Promise<unknown>;
};

export async function readAndHandleMediaTask(
  redis: MediaWorkerRedis,
  options: HandleMediaTaskOptions & { consumer: string; blockMs?: number }
): Promise<boolean> {
  const read = normalizeStreamRead(await redis.xReadGroup(
    streamConsumerGroups.mediaTasks,
    options.consumer,
    [{ key: audioStreamNames.mediaTasks, id: ">" }],
    { COUNT: 1, BLOCK: options.blockMs ?? 5000 }
  ));
  const item = read?.[0]?.messages?.[0];
  if (!item) return false;

  const bus = new RedisStreamsBus(redis);
  await bus.handleMessage<MediaTaskMessage>({
    stream: audioStreamNames.mediaTasks,
    group: streamConsumerGroups.mediaTasks,
    id: item.id,
    fields: item.message,
    handler: (message) => handleMediaTask(message, options)
  });
  return true;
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
