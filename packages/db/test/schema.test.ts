import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

const schema = readFileSync(resolve("schema.sql"), "utf8").toLowerCase();

describe("database schema", () => {
  test("contains production control-plane job columns", () => {
    for (const column of [
      "owner_subject",
      "owner_issuer",
      "owner_username",
      "owner_email",
      "owner_display_name",
      "normalized_storage_key",
      "media_kind",
      "error_transient",
      "resume_stage",
      "asr_json",
      "diarization_json"
    ]) {
      expect(schema).toContain(column);
    }
  });

  test("contains persisted job events with admin-visible warning fields", () => {
    expect(schema).toContain("create table if not exists job_events");
    for (const column of ["job_id", "severity", "code", "message", "data", "created_at"]) {
      expect(schema).toContain(column);
    }
  });

  test("indexes ownership, status, and event dashboard queries", () => {
    for (const indexName of ["jobs_owner_subject_idx", "jobs_status_created_at_idx", "job_events_job_id_created_at_idx"]) {
      expect(schema).toContain(indexName);
    }
  });
});
