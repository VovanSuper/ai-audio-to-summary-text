import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";

import { buildServer, type ApiDb, type ApiRedis } from "../src/server.js";

class FakeDb implements ApiDb {
  jobs = [
    this.job({ id: "job-owned", owner_subject: "user-1", status: "queued" }),
    this.job({ id: "job-other", owner_subject: "user-2", status: "completed" }),
    this.job({ id: "job-resumable", owner_subject: "user-2", status: "failed_resumable", resume_stage: "transcribing" })
  ];
  events = [
    this.event({ id: "event-owned", job_id: "job-owned", owner_subject: "user-1" }),
    this.event({ id: "event-other", job_id: "job-other", owner_subject: "user-2" }),
    this.event({ id: "event-system", job_id: null, owner_subject: null })
  ];

  async query(sql: string, values: unknown[] = []) {
    if (sql.includes("from jobs") && sql.includes("order by created_at")) {
      const owner = values[0] as string | null;
      const rows = owner ? this.jobs.filter((job) => job.owner_subject === owner) : this.jobs;
      return { rows, rowCount: rows.length };
    }
    if (sql.includes("from jobs") && sql.includes("where id = $1")) {
      const job = this.jobs.find((row) => row.id === values[0]);
      return { rows: job ? [job] : [], rowCount: job ? 1 : 0 };
    }
    if (sql.includes("from job_events")) {
      const owner = values[0] as string | null;
      const rows = owner
        ? this.events.filter((event) => event.owner_subject === owner)
        : this.events;
      return { rows, rowCount: rows.length };
    }
    if (sql.includes("update jobs") && sql.includes("failed_resumable")) {
      const job = this.jobs.find((row) => row.id === values[0] && row.status === "failed_resumable");
      if (!job) return { rows: [], rowCount: 0 };
      job.status = "queued";
      return { rows: [job], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }

  async end() {}

  private job(overrides: Partial<Record<string, any>>) {
    return {
      id: randomUUID(),
      status: "queued",
      status_message: "Queued",
      progress_percent: 5,
      owner_subject: "user-1",
      owner_username: "user",
      owner_email: "user@example.com",
      owner_display_name: "User",
      original_filename: "meeting.mp3",
      size_bytes: 10,
      duration_seconds: null,
      detected_format: null,
      audio_codec: null,
      error_code: null,
      error_message: null,
      resume_stage: null,
      attempt_count: 0,
      created_at: new Date("2026-01-01T00:00:00.000Z"),
      updated_at: new Date("2026-01-01T00:00:00.000Z"),
      completed_at: null,
      ...overrides
    };
  }

  private event(overrides: Partial<Record<string, any>>) {
    return {
      id: randomUUID(),
      job_id: "job-owned",
      owner_subject: "user-1",
      severity: "warning",
      code: "TEST_WARNING",
      message: "Test warning",
      data: {},
      created_at: new Date("2026-01-01T00:00:00.000Z"),
      ...overrides
    };
  }
}

class FakeRedis implements ApiRedis {
  added: Array<{ stream: string; fields: Record<string, string> }> = [];

  async connect() {}
  async quit() {}
  async ping() { return "PONG"; }
  async xAdd(stream: string, _id: "*", fields: Record<string, string>) {
    this.added.push({ stream, fields });
    return `${this.added.length}-0`;
  }
  async xAck() { return 1; }
}

describe("dashboard API routes", () => {
  test("normal users see only their own jobs and events", async () => {
    const app = await buildServer({ db: new FakeDb(), redis: new FakeRedis(), skipSchema: true, skipStorage: true });

    const jobs = await app.inject({ method: "GET", url: "/v1/audio-jobs?scope=all", headers: { "x-audioscratch-subject": "user-1" } });
    const events = await app.inject({ method: "GET", url: "/v1/events?scope=all", headers: { "x-audioscratch-subject": "user-1" } });

    expect(jobs.json().items.map((item: any) => item.job_id)).toEqual(["job-owned"]);
    expect(events.json().items.map((item: any) => item.id)).toEqual(["event-owned"]);
    await app.close();
  });

  test("admins can see all jobs, initiators, and system events", async () => {
    const app = await buildServer({ db: new FakeDb(), redis: new FakeRedis(), skipSchema: true, skipStorage: true });

    const jobs = await app.inject({
      method: "GET",
      url: "/v1/audio-jobs?scope=all",
      headers: { "x-audioscratch-subject": "admin", "x-audioscratch-roles": "audioscratch-admin" }
    });
    const events = await app.inject({
      method: "GET",
      url: "/v1/events?scope=all",
      headers: { "x-audioscratch-subject": "admin", "x-audioscratch-roles": "audioscratch-admin" }
    });

    expect(jobs.json().items).toHaveLength(3);
    expect(jobs.json().items[0].owner).toEqual(expect.objectContaining({ subject: "user-1" }));
    expect(events.json().items.map((item: any) => item.id)).toEqual(["event-owned", "event-other", "event-system"]);
    await app.close();
  });

  test("only admins can resume failed_resumable jobs and dispatch the correct model task stream", async () => {
    const redis = new FakeRedis();
    const app = await buildServer({ db: new FakeDb(), redis, skipSchema: true, skipStorage: true });

    const forbidden = await app.inject({
      method: "POST",
      url: "/v1/audio-jobs/job-resumable/resume",
      headers: { "x-audioscratch-subject": "user-1" }
    });
    const accepted = await app.inject({
      method: "POST",
      url: "/v1/audio-jobs/job-resumable/resume",
      headers: { "x-audioscratch-subject": "admin", "x-audioscratch-roles": "audioscratch-admin" }
    });

    expect(forbidden.statusCode).toBe(403);
    expect(accepted.statusCode).toBe(202);
    expect(redis.added[0].stream).toBe("audio.model.tasks");
    await app.close();
  });
});
