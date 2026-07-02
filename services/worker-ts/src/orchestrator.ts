import {
  audioStreamNames,
  createStreamEnvelope,
  mediaPolicyFromEnv,
  type MediaPolicy,
  type MediaResultMessage,
  type ModelResultMessage,
  type ModelTaskMessage,
  type StreamEnvelope
} from "@audioscratch/shared/src/contracts";
import type { TranscriptSegment } from "./pipeline-contracts";
import { mockSummary, ollamaSummary, openAICompatibleSummary } from "./pipeline-summary";

export type OrchestratorDb = {
  getJob(jobId: string): Promise<Record<string, any> | null>;
  applyJobPatch(jobId: string, patch: Record<string, unknown>, idempotencyKey?: string): Promise<boolean>;
};

export type OrchestratorPublisher = {
  publish(stream: string, message: StreamEnvelope<unknown>): Promise<void>;
};

export type WorkerOrchestratorOptions = {
  maxAttempts?: number;
  mediaPolicy?: MediaPolicy;
  summaryProvider?: SummaryProvider;
};

export type SummaryProvider = (transcript: TranscriptSegment[]) => Promise<Record<string, unknown>> | Record<string, unknown>;

export class WorkerOrchestrator {
  private readonly maxAttempts: number;
  private readonly mediaPolicy: MediaPolicy;
  private readonly summaryProvider: SummaryProvider;

  constructor(
    private readonly db: OrchestratorDb,
    private readonly publisher: OrchestratorPublisher,
    options: WorkerOrchestratorOptions = {}
  ) {
    this.maxAttempts = options.maxAttempts ?? 3;
    this.mediaPolicy = options.mediaPolicy ?? mediaPolicyFromEnv();
    this.summaryProvider = options.summaryProvider ?? summaryProviderFromEnv();
  }

  async handleJobAccepted(message: StreamEnvelope<{ type: string }>): Promise<void> {
    const job = await this.requireJob(message.job_id);
    const nextAttempt = Number(job.attempt_count ?? 0) + 1;
    const applied = await this.db.applyJobPatch(message.job_id, {
      status: "validating",
      status_message: "Dispatched to media service",
      progress_percent: 10,
      attempt_count: nextAttempt
    }, message.idempotency_key);
    if (!applied) return;
    await this.publisher.publish(audioStreamNames.mediaTasks, createStreamEnvelope({
      job_id: message.job_id,
      stage: "validating",
      attempt: nextAttempt,
      idempotency_key: `${message.job_id}:media-task:${nextAttempt}`,
      payload: {
        type: "media.extract_wav",
        input_storage_key: job.storage_key,
        policy: this.mediaPolicy
      }
    }));
  }

  async handleMediaResult(message: StreamEnvelope<MediaResultMessage>): Promise<void> {
    const job = await this.requireJob(message.job_id);
    if (this.hasProcessed(job, message.idempotency_key)) return;
    const result = message.payload;
    if (result.status !== "ok" || !result.media) {
      if (result.status === "retryable_error") {
        await this.handleRetryableMediaError(message);
        return;
      }
      await this.db.applyJobPatch(message.job_id, {
        status: "rejected",
        error_code: result.error?.code ?? "MEDIA_FAILED",
        error_message: result.error?.message ?? "Media processing failed",
        error_transient: result.error?.transient ?? false
      }, message.idempotency_key);
      return;
    }
    const applied = await this.db.applyJobPatch(message.job_id, {
      status: "transcribing",
      status_message: "Dispatched to model sidecar",
      progress_percent: 45,
      media_kind: result.media.kind,
      detected_format: result.media.detected_format,
      audio_codec: result.media.audio_codec,
      duration_seconds: result.media.duration_seconds,
      normalized_storage_key: result.media.normalized_storage_key
    });
    if (!applied) return;
    await this.publisher.publish(audioStreamNames.modelTasks, createStreamEnvelope({
      job_id: message.job_id,
      stage: "transcribing",
      attempt: message.attempt,
      idempotency_key: `${message.job_id}:model-task:${message.attempt}`,
      payload: {
        type: "model.asr_diarize",
        normalized_storage_key: result.media.normalized_storage_key,
        ...modelProviderConfig()
      }
    }));
    await this.db.applyJobPatch(message.job_id, {}, message.idempotency_key);
  }

  async handleModelResult(message: StreamEnvelope<ModelResultMessage>): Promise<void> {
    const result = message.payload;
    if (result.status === "retryable_error") {
      await this.handleRetryableModelError(message);
      return;
    }
    if (result.status !== "ok") {
      await this.db.applyJobPatch(message.job_id, {
        status: "failed",
        error_code: result.error?.code ?? "MODEL_FAILED",
        error_message: result.error?.message ?? "Model processing failed",
        error_transient: false
      }, message.idempotency_key);
      return;
    }
    const transcript = this.transcriptFromAsr(result.asr_json);
    const summary = await this.summaryProvider(transcript);
    await this.db.applyJobPatch(message.job_id, {
      status: "completed",
      status_message: "Processing completed",
      progress_percent: 100,
      asr_json: result.asr_json,
      diarization_json: result.diarization_json,
      transcript_json: transcript,
      summary_json: summary,
      completed_at: new Date().toISOString()
    }, message.idempotency_key);
  }

  private async handleRetryableMediaError(message: StreamEnvelope<MediaResultMessage>): Promise<void> {
    const job = await this.requireJob(message.job_id);
    const error = message.payload.error;
    const currentAttempt = Number(job.attempt_count ?? message.attempt);
    const pastCap = currentAttempt >= this.maxAttempts;
    const nextAttempt = pastCap ? currentAttempt : currentAttempt + 1;
    const applied = await this.db.applyJobPatch(message.job_id, {
      status: pastCap ? "failed_resumable" : "retrying",
      attempt_count: nextAttempt,
      error_code: error?.code ?? "MEDIA_RETRYABLE_ERROR",
      error_message: error?.message ?? "Media service reported retryable error",
      error_transient: true,
      resume_stage: error?.resume_stage ?? "validating"
    }, message.idempotency_key);
    if (!applied || pastCap) return;
    await this.publisher.publish(audioStreamNames.mediaTasks, createStreamEnvelope({
      job_id: message.job_id,
      stage: "validating",
      attempt: nextAttempt,
      idempotency_key: `${message.job_id}:media-task:${nextAttempt}`,
      payload: {
        type: "media.extract_wav",
        input_storage_key: job.storage_key,
        policy: this.mediaPolicy
      }
    }));
  }

  private async handleRetryableModelError(message: StreamEnvelope<ModelResultMessage>): Promise<void> {
    const job = await this.requireJob(message.job_id);
    const error = message.payload.error;
    const currentAttempt = Number(job.attempt_count ?? message.attempt);
    const pastCap = currentAttempt >= this.maxAttempts;
    const nextAttempt = pastCap ? currentAttempt : currentAttempt + 1;
    const applied = await this.db.applyJobPatch(message.job_id, {
      status: pastCap ? "failed_resumable" : "retrying",
      attempt_count: nextAttempt,
      error_code: error?.code ?? "MODEL_RETRYABLE_ERROR",
      error_message: error?.message ?? "Model sidecar reported retryable error",
      error_transient: true,
      resume_stage: error?.resume_stage ?? message.stage
    }, message.idempotency_key);
    if (!applied || pastCap) return;
    await this.publisher.publish(audioStreamNames.modelTasks, createStreamEnvelope({
      job_id: message.job_id,
      stage: "transcribing",
      attempt: nextAttempt,
      idempotency_key: `${message.job_id}:model-task:${nextAttempt}`,
      payload: {
        type: "model.asr_diarize",
        normalized_storage_key: job.normalized_storage_key ?? `normalized/${message.job_id}.wav`,
        ...modelProviderConfig()
      }
    }));
  }

  private async requireJob(jobId: string): Promise<Record<string, any>> {
    const job = await this.db.getJob(jobId);
    if (!job) throw new Error("JOB_NOT_FOUND");
    return job;
  }

  private hasProcessed(job: Record<string, any>, idempotencyKey: string): boolean {
    const keys = job.processed_idempotency_keys ?? job.processed_keys;
    return Array.isArray(keys) && keys.includes(idempotencyKey);
  }

  private transcriptFromAsr(asr: unknown): TranscriptSegment[] {
    const words = typeof asr === "object" && asr && "words" in asr && Array.isArray((asr as any).words) ? (asr as any).words : [];
    return words.map((word: any) => ({
      speaker: word.speaker ?? "Speaker 1",
      start_seconds: word.start ?? 0,
      end_seconds: word.end ?? 0,
      text: word.text ?? ""
    }));
  }
}

export function summaryProviderFromEnv(env: Record<string, string | undefined> = process.env): SummaryProvider {
  const provider = (env.SUMMARY_PROVIDER ?? "mock").toLowerCase();
  if (provider === "ollama") return ollamaSummary;
  if (["openai", "openai-compatible", "openai_compatible", "lmstudio", "lm-studio"].includes(provider)) {
    return openAICompatibleSummary;
  }
  return mockSummary;
}

function modelProviderConfig(env: Record<string, string | undefined> = process.env): Omit<ModelTaskMessage, "type" | "normalized_storage_key"> {
  return {
    asr_model: env.ASR_MODEL ?? "mock-asr",
    diarization_model: env.DIARIZATION_MODEL ?? "mock-diarization"
  };
}
