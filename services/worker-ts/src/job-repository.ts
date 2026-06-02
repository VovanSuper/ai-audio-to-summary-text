export const activeWorkerStatuses = ["validating", "normalizing", "transcribing", "diarizing", "aligning", "summarizing"] as const;
export const rejectionErrors = new Set(["UNSUPPORTED_MEDIA_TYPE", "NOT_AUDIO", "AUDIO_DURATION_TOO_LONG"]);

export const stageToErrorCode: Record<string, string> = {
  validating: "AUDIO_DECODE_FAILED",
  normalizing: "AUDIO_DECODE_FAILED",
  transcribing: "ASR_FAILED",
  diarizing: "DIARIZATION_FAILED",
  aligning: "ALIGNMENT_FAILED",
  summarizing: "SUMMARY_FAILED"
};

export const internalErrorCode = "INTERNAL_ERROR";

export type Queryable = {
  query(sql: string, values?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>;
};

export type JobQueue = {
  enqueue(jobId: string): Promise<void>;
};

export function log(event: string, data: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), service: "worker-ts", event, ...data }));
}

export async function claimQueuedJob(pool: Queryable, jobId: string, workerId: string): Promise<Record<string, any> | null> {
  const result = await pool.query(
    `
    update jobs
    set status = 'validating',
        status_message = 'Worker claimed job',
        progress_percent = coalesce(progress_percent, 5),
        worker_id = $2,
        heartbeat_at = now(),
        attempt_count = attempt_count + 1,
        updated_at = now()
    where id = $1 and status = 'queued'
    returning *
    `,
    [jobId, workerId]
  );
  return result.rows[0] ?? null;
}

export async function requeueStaleJobs(pool: Queryable, queue: JobQueue, staleAfterSeconds: number): Promise<string[]> {
  const result = await pool.query(
    `
    update jobs
    set status = 'queued',
        status_message = 'Requeued after stale worker heartbeat',
        progress_percent = 5,
        worker_id = null,
        last_requeued_at = now(),
        updated_at = now()
    where status in ('validating', 'normalizing', 'transcribing', 'diarizing', 'aligning', 'summarizing')
      and heartbeat_at is not null
      and heartbeat_at < now() - ($1::text)::interval
    returning id
    `,
    [`${staleAfterSeconds} seconds`]
  );
  const jobIds = result.rows.map((row) => String(row.id));
  for (const jobId of jobIds) {
    await queue.enqueue(jobId);
  }
  if (jobIds.length > 0) {
    log("jobs.requeued_stale", { count: jobIds.length, job_ids: jobIds });
  }
  return jobIds;
}

export async function setStatus(pool: Queryable, jobId: string, status: string, message?: string, progressPercent?: number): Promise<void> {
  log("job.status", { job_id: jobId, status, message, progress_percent: progressPercent });
  const result = await pool.query(
    "update jobs set status = $2, status_message = $3, progress_percent = coalesce($4, progress_percent), heartbeat_at = now(), updated_at = now() where id = $1 and status <> 'cancelled'",
    [jobId, status, message ?? null, progressPercent ?? null]
  );
  if (result.rowCount === 0) throw new Error("JOB_CANCELLED");
}

export async function reportMediaInfo(pool: Queryable, jobId: string, metadata: Record<string, unknown>): Promise<void> {
  const result = await pool.query(
    `update jobs set
      content_type_detected = $2,
      duration_seconds = $3,
      detected_format = $4,
      audio_codec = $5,
      metadata_json = metadata_json || $6::jsonb,
      heartbeat_at = now(),
      updated_at = now()
    where id = $1 and status <> 'cancelled'`,
    [
      jobId,
      metadata.content_type_detected as string,
      metadata.audio_duration_seconds as number,
      metadata.detected_format as string,
      metadata.audio_codec as string,
      JSON.stringify(metadata)
    ]
  );
  if (result.rowCount === 0) throw new Error("JOB_CANCELLED");
}

export async function markRejected(pool: Queryable, jobId: string, code: string): Promise<void> {
  const messages: Record<string, string> = {
    UNSUPPORTED_MEDIA_TYPE: "Unsupported or invalid audio container.",
    NOT_AUDIO: "File does not contain a valid audio stream.",
    AUDIO_DURATION_TOO_LONG: "Audio duration exceeds the 2 hour limit."
  };
  const result = await pool.query(
    "update jobs set status = 'rejected', status_message = $3, progress_percent = 100, error_code = $2, error_message = $3, heartbeat_at = null, worker_id = null, updated_at = now() where id = $1 and status <> 'cancelled'",
    [jobId, code, messages[code] ?? "Audio file was rejected."]
  );
  if (result.rowCount === 0) {
    log("job.rejection_skipped_cancelled", { job_id: jobId, code });
    return;
  }
  log("job.rejected", { job_id: jobId, code });
}

export async function markFailed(pool: Queryable, jobId: string, message: string, code: string = internalErrorCode): Promise<void> {
  const result = await pool.query(
    "update jobs set status = 'failed', status_message = $2, progress_percent = 100, error_code = $3, error_message = $2, heartbeat_at = null, worker_id = null, updated_at = now() where id = $1 and status <> 'cancelled'",
    [jobId, message.slice(0, 1000), code]
  );
  if (result.rowCount === 0) {
    log("job.failure_skipped_cancelled", { job_id: jobId, code, message: message.slice(0, 1000) });
    return;
  }
  log("job.failed", { job_id: jobId, code, message: message.slice(0, 1000) });
}

export async function markCompleted(
  pool: Queryable,
  jobId: string,
  metadata: Record<string, unknown>,
  transcript: unknown,
  summary: unknown
): Promise<boolean> {
  const result = await pool.query(
    `update jobs
      set status = 'completed',
          status_message = 'Processing completed',
          progress_percent = 100,
          content_type_detected = $2,
          duration_seconds = $3,
          detected_format = $4,
          audio_codec = $5,
          transcript_json = $6::jsonb,
          summary_json = $7::jsonb,
          metadata_json = $8::jsonb,
          heartbeat_at = null,
          worker_id = null,
          updated_at = now(),
          completed_at = now()
      where id = $1 and status <> 'cancelled'`,
    [
      jobId,
      metadata.content_type_detected,
      metadata.audio_duration_seconds,
      metadata.detected_format,
      metadata.audio_codec,
      JSON.stringify(transcript),
      JSON.stringify(summary),
      JSON.stringify(metadata)
    ]
  );
  return result.rowCount !== 0;
}
