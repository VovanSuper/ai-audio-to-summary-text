import { afterEach, describe, expect, test, vi } from "vitest";
import { promisify } from "node:util";

describe("pipeline media subprocesses", () => {
  afterEach(() => {
    vi.doUnmock("node:child_process");
    vi.resetModules();
  });

  test("ffprobe runs with a bounded subprocess timeout", async () => {
    const execFile: any = vi.fn((_command, _args, optionsOrCallback, maybeCallback) => {
      const callback = typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback;
      callback(null, JSON.stringify({ streams: [], format: {} }), "");
    });
    execFile[promisify.custom] = vi.fn((command, args, options) => {
      execFile(command, args, options, vi.fn());
      return Promise.resolve({ stdout: JSON.stringify({ streams: [], format: {} }), stderr: "" });
    });
    vi.doMock("node:child_process", () => ({ execFile }));

    const { ffprobe } = await import("../src/pipeline-media.js");
    await ffprobe("input.wav");

    expect(execFile.mock.calls[0][2]).toEqual(expect.objectContaining({
      timeout: 120_000,
      maxBuffer: 10 * 1024 * 1024
    }));
  });

  test("normalizeAudio scales ffmpeg timeout by media duration", async () => {
    const execFile: any = vi.fn((_command, _args, optionsOrCallback, maybeCallback) => {
      const callback = typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback;
      callback(null, "", "");
    });
    execFile[promisify.custom] = vi.fn((command, args, options) => {
      execFile(command, args, options, vi.fn());
      return Promise.resolve({ stdout: "", stderr: "" });
    });
    vi.doMock("node:child_process", () => ({ execFile }));

    const { normalizeAudio } = await import("../src/pipeline-media.js");
    await normalizeAudio("input.wav", "output.wav", 90);

    expect(execFile.mock.calls[0][2]).toEqual(expect.objectContaining({
      timeout: 180_000,
      maxBuffer: 10 * 1024 * 1024
    }));
  });
});
