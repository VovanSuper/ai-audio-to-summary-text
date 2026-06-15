import {
  audioStreamNames,
  createStreamEnvelope,
  type MediaResultMessage,
  type ModelResultMessage,
  type StreamEnvelope
} from "@audioscratch/shared/src/contracts.js";

export type OrchestratorDb = {
  getJob(jobId: string): Promise<Record<string, any> | null>;
  applyJobPatch(jobId: string, patch: Record<string, unknown>, idempotencyKey?: string): Promise<boolean>;
};

export type OrchestratorPublisher = {
  publish(stream: string, message: StreamEnvelope<unknown>): Promise<void>;
};

export type WorkerOrchestratorOptions = {
  maxAttempts?: number;
};

const defaultMediaPolicy = {
  allowed_kinds: ["audio" as const],
  max_duration_seconds: 7200,
  target_audio: { container: "wav" as const, sample_rate_hz: 16000, channels: 1 }
};

export class WorkerOrchestrator {
  private readonly maxAttempts: number;

  constructor(
    private readonly db: OrchestratorDb,
    private readonly publisher: OrchestratorPublisher,
    options: WorkerOrchestratorOptions = {}
  ) {
    this.maxAttempts = options.maxAttempts ?? 3;
  }

  async handleJobAccepted(message: StreamEnvelope<{ type: string }>): Promise<void> {
    const job = await this.requireJob(message.job_id);
    await this.db.applyJobPatch(message.job_id, {
      status: "validating",
      status_message: "Dispatched to media service",
      progress_percent: 10
    }, message.idempotency_key);
    await this.publisher.publish(audioStreamNames.mediaTasks, createStreamEnvelope({
      job_id: message.job_id,
      stage: "validating",
      attempt: Number(job.attempt_count ?? 0) + 1,
      idempotency_key: `${message.job_id}:media-task:${Number(job.attempt_count ?? 0) + 1}`,
      payload: {
        type: "media.extract_wav",
        input_storage_key: job.storage_key,
        policy: defaultMediaPolicy
      }
    }));
  }

  async handleMediaResult(message: StreamEnvelope<MediaResultMessage>): Promise<void> {
    const result = message.payload;
    if (result.status !== "ok" || !result.media) {
      await this.db.applyJobPatch(message.job_id, {
        status: result.status === "retryable_error" ? "retrying" : "rejected",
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
    }, message.idempotency_key);
    if (!applied) return;
    await this.publisher.publish(audioStreamNames.modelTasks, createStreamEnvelope({
      job_id: message.job_id,
      stage: "transcribing",
      attempt: message.attempt,
      idempotency_key: `${message.job_id}:model-task:${message.attempt}`,
      payload: {
        type: "model.asr_diarize",
        normalized_storage_key: result.media.normalized_storage_key,
        asr_model: "mock-asr",
        diarization_model: "mock-diarization"
      }
    }));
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
    await this.db.applyJobPatch(message.job_id, {
      status: "completed",
      status_message: "Processing completed",
      progress_percent: 100,
      asr_json: result.asr_json,
      diarization_json: result.diarization_json,
      transcript_json: this.transcriptFromAsr(result.asr_json),
      summary_json: this.mockSummary(),
      completed_at: new Date().toISOString()
    }, message.idempotency_key);
  }

  private async handleRetryableModelError(message: StreamEnvelope<ModelResultMessage>): Promise<void> {
    const job = await this.requireJob(message.job_id);
    const error = message.payload.error;
    const pastCap = Number(job.attempt_count ?? message.attempt) >= this.maxAttempts;
    await this.db.applyJobPatch(message.job_id, {
      status: pastCap ? "failed_resumable" : "retrying",
      error_code: error?.code ?? "MODEL_RETRYABLE_ERROR",
      error_message: error?.message ?? "Model sidecar reported retryable error",
      error_transient: true,
      resume_stage: error?.resume_stage ?? message.stage
    }, message.idempotency_key);
  }

  private async requireJob(jobId: string): Promise<Record<string, any>> {
    const job = await this.db.getJob(jobId);
    if (!job) throw new Error("JOB_NOT_FOUND");
    return job;
  }

  private transcriptFromAsr(asr: unknown) {
    const words = typeof asr === "object" && asr && "words" in asr && Array.isArray((asr as any).words) ? (asr as any).words : [];
    return words.map((word: any) => ({
      speaker: word.speaker ?? "Speaker 1",
      start_seconds: word.start ?? 0,
      end_seconds: word.end ?? 0,
      text: word.text ?? ""
    }));
  }

  private mockSummary() {
    return {
      title: "Mock Audio Summary",
      short_summary: "Mock summary generated by the TypeScript orchestrator vertical slice.",
      key_points: [],
      decisions: [],
      action_items: [],
      open_questions: [],
      speaker_notes: [],
      warnings: []
    };
  }
}
