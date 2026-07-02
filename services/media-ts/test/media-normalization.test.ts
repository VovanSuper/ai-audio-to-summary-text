import { describe, expect, test } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { LocalWavExtractor, defaultMediaPolicy, normalizeAudio, type MediaProbe } from "../src/media";

const probe: MediaProbe = {
  kind: "audio",
  detected_format: "mp3",
  audio_codec: "mp3",
  duration_seconds: 90
};

describe("normalizeAudio", () => {
  test("runs ffmpeg with target WAV args and duration-scaled timeout", async () => {
    const calls: unknown[][] = [];
    const runner = async (command: string, args: string[], options: { timeout: number; maxBuffer: number }) => {
      calls.push([command, args, options]);
      return { stdout: "" };
    };

    await normalizeAudio("input.mp3", "output.wav", probe, defaultMediaPolicy, runner);

    expect(calls[0]).toEqual([
      "ffmpeg",
      ["-hide_banner", "-nostdin", "-nostats", "-loglevel", "error", "-y", "-i", "input.mp3", "-vn", "-ac", "1", "-ar", "16000", "-f", "wav", "output.wav"],
      { timeout: 180_000, maxBuffer: 10 * 1024 * 1024 }
    ]);
  });
});

describe("LocalWavExtractor", () => {
  test("normalizes from storage key to normalized job WAV key under storage root", async () => {
    const root = await mkdtemp(join(tmpdir(), "audioscratch-storage-"));
    await writeFile(join(root, "input.bin"), Buffer.from("media"));
    const calls: unknown[][] = [];
    const extractor = new LocalWavExtractor(root, defaultMediaPolicy, async (command, args, options) => {
      calls.push([command, args, options]);
      return { stdout: "" };
    });

    await expect(extractor.extractWav("input.bin", "job-1", probe)).resolves.toBe("normalized/job-1.wav");
    expect(calls[0]).toEqual([
      "ffmpeg",
      [
        "-hide_banner",
        "-nostdin",
        "-nostats",
        "-loglevel",
        "error",
        "-y",
        "-i",
        join(root, "input.bin"),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "wav",
        join(root, "normalized", "job-1.wav")
      ],
      { timeout: 180_000, maxBuffer: 10 * 1024 * 1024 }
    ]);
    await rm(root, { recursive: true, force: true });
  });

  test("rejects input storage keys outside the storage root before running ffmpeg", async () => {
    const root = await mkdtemp(join(tmpdir(), "audioscratch-storage-"));
    const extractor = new LocalWavExtractor(root, defaultMediaPolicy, async () => {
      throw new Error("ffmpeg should not run");
    });

    await expect(extractor.extractWav("../secret.bin", "job-1", probe)).rejects.toThrow(/outside storage root/i);
    await rm(root, { recursive: true, force: true });
  });

  test("rejects job ids that would write outside the normalized directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "audioscratch-storage-"));
    const extractor = new LocalWavExtractor(root, defaultMediaPolicy, async () => {
      throw new Error("ffmpeg should not run");
    });

    await expect(extractor.extractWav("input.bin", "../escape", probe)).rejects.toThrow(/outside normalized directory/i);
    await rm(root, { recursive: true, force: true });
  });
});
