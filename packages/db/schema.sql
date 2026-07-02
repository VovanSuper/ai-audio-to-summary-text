create table if not exists jobs (
  id uuid primary key,
  status text not null,
  status_message text,
  progress_percent integer,
  original_filename text not null,
  content_type_reported text,
  content_type_detected text,
  owner_subject text,
  owner_issuer text,
  owner_username text,
  owner_email text,
  owner_display_name text,
  media_kind text,
  size_bytes bigint not null,
  storage_key text not null,
  normalized_storage_key text,
  duration_seconds double precision,
  detected_format text,
  audio_codec text,
  error_code text,
  error_message text,
  error_transient boolean,
  resume_stage text,
  asr_json jsonb,
  diarization_json jsonb,
  transcript_json jsonb,
  summary_json jsonb,
  metadata_json jsonb not null default '{}'::jsonb,
  processed_idempotency_keys text[] not null default '{}'::text[],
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
alter table jobs add column if not exists owner_subject text;
alter table jobs add column if not exists owner_issuer text;
alter table jobs add column if not exists owner_username text;
alter table jobs add column if not exists owner_email text;
alter table jobs add column if not exists owner_display_name text;
alter table jobs add column if not exists media_kind text;
alter table jobs add column if not exists normalized_storage_key text;
alter table jobs add column if not exists error_transient boolean;
alter table jobs add column if not exists resume_stage text;
alter table jobs add column if not exists asr_json jsonb;
alter table jobs add column if not exists diarization_json jsonb;
alter table jobs add column if not exists processed_idempotency_keys text[] not null default '{}'::text[];

create table if not exists job_events (
  id uuid primary key,
  job_id uuid references jobs(id) on delete cascade,
  severity text not null,
  code text not null,
  message text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists jobs_owner_subject_idx on jobs(owner_subject);
create index if not exists jobs_status_created_at_idx on jobs(status, created_at desc, id desc);
create index if not exists job_events_job_id_created_at_idx on job_events(job_id, created_at desc, id desc);
