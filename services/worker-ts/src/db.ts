import pg from "pg";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? "postgres://audioscratch:audioscratch@localhost:5432/audioscratch"
});

export const schemaSql = `
create table if not exists jobs (
  id uuid primary key,
  status text not null,
  status_message text,
  progress_percent integer,
  original_filename text not null,
  content_type_reported text,
  content_type_detected text,
  size_bytes bigint not null,
  storage_key text not null,
  duration_seconds double precision,
  detected_format text,
  audio_codec text,
  error_code text,
  error_message text,
  transcript_json jsonb,
  summary_json jsonb,
  metadata_json jsonb not null default '{}'::jsonb,
  worker_id text,
  heartbeat_at timestamptz,
  attempt_count integer not null default 0,
  last_requeued_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table jobs add column if not exists status_message text;
alter table jobs add column if not exists progress_percent integer;
alter table jobs add column if not exists worker_id text;
alter table jobs add column if not exists heartbeat_at timestamptz;
alter table jobs add column if not exists attempt_count integer not null default 0;
alter table jobs add column if not exists last_requeued_at timestamptz;
`;

export async function ensureSchema(): Promise<void> {
  await pool.query(schemaSql);
}
