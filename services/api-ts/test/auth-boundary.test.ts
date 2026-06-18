import { describe, expect, test } from "vitest";
import { mkdir } from "node:fs/promises";

import { buildServer, type ApiDb, type ApiRedis } from "../src/server.js";
import type { AuthConfig, TokenVerifier } from "../src/auth.js";

const authConfig: AuthConfig = {
  enabled: true,
  issuerUrl: "https://auth.example.test/realms/audio",
  audience: "api-client",
  adminRoles: ["audioscratch-admin"]
};

// Maps opaque test tokens to claims so jose / network is never touched.
const verifyToken: TokenVerifier = async (token) => {
  if (token === "user-token") return { sub: "user-1", iss: authConfig.issuerUrl, realm_access: { roles: ["user"] } };
  if (token === "admin-token") return { sub: "admin", iss: authConfig.issuerUrl, realm_access: { roles: ["audioscratch-admin"] } };
  throw new Error("unknown token");
};

class FakeDb implements ApiDb {
  inserts: unknown[][] = [];
  jobs = [
    this.job({ id: "job-a", owner_subject: "user-1", status: "queued" }),
    this.job({ id: "job-b", owner_subject: "user-2", status: "completed" }),
    this.job({ id: "job-unowned", owner_subject: null, status: "completed" })
  ];

  async query(sql: string, values: unknown[] = []) {
    if (sql.includes("select 1")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
    if (sql.includes("insert into jobs")) {
      this.inserts.push(values);
      return { rows: [{ created_at: new Date("2026-01-01T00:00:00.000Z") }], rowCount: 1 };
    }
    if (sql.includes("select * from jobs where id = $1")) {
      const row = this.jobs.find((job) => job.id === values[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (sql.includes("from jobs") && sql.includes("order by created_at")) {
      const owner = values[0] as string | null;
      const rows = owner ? this.jobs.filter((job) => job.owner_subject === owner) : this.jobs;
      return { rows, rowCount: rows.length };
    }
    return { rows: [], rowCount: 0 };
  }

  async end() {}

  private job(overrides: Partial<Record<string, any>>) {
    return {
      id: "job",
      status: "queued",
      status_message: "Queued",
      progress_percent: 5,
      owner_subject: "user-1",
      owner_issuer: authConfig.issuerUrl,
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
}

class FakeRedis implements ApiRedis {
  enqueued: string[] = [];
  async connect() {}
  async quit() {}
  async ping() { return "PONG"; }
  async xAdd(_stream?: string, _id?: string, fields?: Record<string, string>) {
    if (fields?.job_id) this.enqueued.push(fields.job_id);
    return "1-0";
  }
  async xAck() { return 1; }
}

function makeApp(options: { db?: FakeDb; redis?: FakeRedis; auth?: AuthConfig } = {}) {
  const db = options.db ?? new FakeDb();
  const redis = options.redis ?? new FakeRedis();
  return buildServer({ db, redis, skipSchema: true, skipStorage: true, auth: options.auth ?? authConfig, verifyToken });
}

const boundary = "----audioscratch-test-boundary";

function multipartAudioPayload() {
  return {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.from(
      [
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="meeting.wav"',
        "Content-Type: audio/wav",
        "",
        "audio",
        `--${boundary}--`,
        ""
      ].join("\r\n")
    )
  };
}

describe("auth boundary (AUTH_ENABLED)", () => {
  test("rejects /v1/* without a bearer token", async () => {
    const app = await makeApp();
    const res = await app.inject({ method: "GET", url: "/v1/audio-jobs" });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
    await app.close();
  });

  test("rejects anonymous uploads before applying upload rate limits", async () => {
    await mkdir("/data/uploads", { recursive: true });
    const app = await makeApp({ auth: { ...authConfig, enabled: false } });
    for (let i = 0; i < 5; i += 1) {
      const file = multipartAudioPayload();
      const ok = await app.inject({
        method: "POST",
        url: "/v1/audio-jobs",
        headers: { "x-audioscratch-subject": "warmup", ...file.headers },
        payload: file.payload
      });
      expect(ok.statusCode).toBe(202);
    }
    await app.close();

    const secured = await makeApp();
    const file = multipartAudioPayload();
    const anonymous = await secured.inject({
      method: "POST",
      url: "/v1/audio-jobs",
      headers: file.headers,
      payload: file.payload
    });
    expect(anonymous.statusCode).toBe(401);
    await secured.close();
  });

  test("rejects an unparseable/unknown token with 401", async () => {
    const app = await makeApp();
    const res = await app.inject({ method: "GET", url: "/v1/audio-jobs", headers: { authorization: "Bearer nope" } });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  test("keeps /healthz public", async () => {
    const app = await makeApp();
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    await app.close();
  });

  test("returns the authenticated principal from /v1/me", async () => {
    const app = await makeApp();
    const res = await app.inject({ method: "GET", url: "/v1/me", headers: { authorization: "Bearer user-token" } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      subject: "user-1",
      issuer: authConfig.issuerUrl,
      username: null,
      email: null,
      display_name: null,
      roles: ["user"],
      is_admin: false
    });
    await app.close();
  });

  test("a verified user sees only their own jobs", async () => {
    const app = await makeApp();
    const res = await app.inject({ method: "GET", url: "/v1/audio-jobs", headers: { authorization: "Bearer user-token" } });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.map((item: any) => item.job_id)).toEqual(["job-a"]);
    await app.close();
  });

  test("a normal user cannot fetch an unowned legacy job by id", async () => {
    const app = await makeApp();
    const res = await app.inject({ method: "GET", url: "/v1/audio-jobs/job-unowned", headers: { authorization: "Bearer user-token" } });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  test("an admin token with scope=all sees every job and owner metadata", async () => {
    const app = await makeApp();
    const res = await app.inject({ method: "GET", url: "/v1/audio-jobs?scope=all", headers: { authorization: "Bearer admin-token" } });
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toHaveLength(3);
    expect(res.json().items[0].owner).toEqual(expect.objectContaining({ subject: "user-1", issuer: authConfig.issuerUrl }));
    await app.close();
  });

  test("upload persists the authenticated issuer with owner metadata", async () => {
    await mkdir("/data/uploads", { recursive: true });
    const db = new FakeDb();
    const app = await makeApp({ db });
    const file = multipartAudioPayload();
    const res = await app.inject({
      method: "POST",
      url: "/v1/audio-jobs",
      headers: { authorization: "Bearer user-token", ...file.headers },
      payload: file.payload
    });
    expect(res.statusCode).toBe(202);
    expect(db.inserts[0]).toEqual(expect.arrayContaining(["user-1", authConfig.issuerUrl]));
    await app.close();
  });
});
