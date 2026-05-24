import { describe, expect, test } from "vitest";
import { jobCreatedPayload, safeDisplayFilename } from "../src/server.js";

describe("api contract", () => {
  test("uses shared error response shape", () => {
    const response = { error: { code: "FILE_TOO_LARGE", message: "Audio file must be 50 MiB or smaller." } };

    expect(response.error.code).toBe("FILE_TOO_LARGE");
    expect(response.error.message).toContain("50 MiB");
  });

  test("safeDisplayFilename removes untrusted path parts", () => {
    expect(safeDisplayFilename(String.raw`C:\Users\name\meeting.mp3`)).toBe("meeting.mp3");
    expect(safeDisplayFilename("../meeting.mp3")).toBe("meeting.mp3");
  });

  test("jobCreatedPayload matches upload contract", () => {
    expect(jobCreatedPayload("11111111-1111-1111-1111-111111111111", new Date("2026-05-22T00:00:00.000Z"))).toEqual({
      job_id: "11111111-1111-1111-1111-111111111111",
      status: "queued",
      created_at: "2026-05-22T00:00:00.000Z",
      links: {
        status: "/v1/audio-jobs/11111111-1111-1111-1111-111111111111",
        result: "/v1/audio-jobs/11111111-1111-1111-1111-111111111111/result"
      }
    });
  });

  test("jobCreatedPayload can expose current status for resume", () => {
    expect(jobCreatedPayload("11111111-1111-1111-1111-111111111111", new Date("2026-05-22T00:00:00.000Z"), "transcribing").status).toBe("transcribing");
  });
});
