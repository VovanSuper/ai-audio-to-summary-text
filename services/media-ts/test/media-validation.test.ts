import { describe, expect, test } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defaultMediaPolicy, detectMediaSignature, ffprobe, mediaProbeFailure, validateMedia, validateProbe } from "../src/media";

describe("detectMediaSignature", () => {
  test.each([
    ["mp3-id3", Buffer.from("ID3\x04\x00\x00"), "mp3"],
    ["mp3-frame", Buffer.from([0xff, 0xfb, 0x90, 0x64]), "mp3"],
    ["mp3-frame-crc", Buffer.from([0xff, 0xfa, 0x90, 0x64]), "mp3"],
    ["mp3-frame-mpeg25", Buffer.from([0xff, 0xe3, 0x18, 0x00]), "mp3"],
    ["wav", Buffer.from("RIFFxxxxWAVE"), "wav"],
    ["flac", Buffer.from("fLaC\x00\x00"), "flac"],
    ["ogg", Buffer.from("OggS\x00\x02"), "ogg"],
    ["webm", Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00]), "webm"],
    ["m4a", Buffer.from("\x00\x00\x00\x18ftypM4A "), "m4a"],
    ["mp4", Buffer.from("\x00\x00\x00\x18ftypisom"), "m4a"]
  ])("detects %s", (_name, header, expected) => {
    expect(detectMediaSignature(header)).toBe(expected);
  });

  test("returns null for unsupported signatures", () => {
    expect(detectMediaSignature(Buffer.from("not media"))).toBeNull();
  });
});

describe("ffprobe", () => {
  test("runs with fixed args, timeout, and max buffer", async () => {
    const calls: unknown[][] = [];
    const runner = async (command: string, args: string[], options: { timeout: number; maxBuffer: number }) => {
      calls.push([command, args, options]);
      return { stdout: JSON.stringify({ streams: [{ codec_type: "audio", codec_name: "aac" }], format: { duration: "12.5", format_name: "mov,mp4,m4a" } }) };
    };

    await expect(ffprobe("input.m4a", runner)).resolves.toEqual({
      streams: [{ codec_type: "audio", codec_name: "aac" }],
      format: { duration: "12.5", format_name: "mov,mp4,m4a" }
    });
    expect(calls[0]).toEqual([
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", "input.m4a"],
      { timeout: 120_000, maxBuffer: 10 * 1024 * 1024 }
    ]);
  });

  test("maps runner and JSON failures to MEDIA_PROBE_FAILED", async () => {
    await expect(ffprobe("bad.bin", async () => {
      throw new Error("spawn failed");
    })).rejects.toMatchObject(mediaProbeFailure("spawn failed"));

    await expect(ffprobe("bad.bin", async () => ({ stdout: "not json" }))).rejects.toMatchObject(mediaProbeFailure("Invalid ffprobe JSON output."));
  });
});

describe("validateProbe", () => {
  test("returns normalized MediaProbe for an audio stream", () => {
    const result = validateProbe({
      streams: [{ codec_type: "audio", codec_name: "aac" }],
      format: { duration: "12.5", format_name: "mov,mp4,m4a" }
    }, defaultMediaPolicy);

    expect(result).toEqual({
      ok: true,
      probe: { kind: "audio", detected_format: "mov,mp4,m4a", audio_codec: "aac", duration_seconds: 12.5 }
    });
  });

  test("rejects probes with no usable audio", () => {
    expect(validateProbe({ streams: [{ codec_type: "video" }], format: { duration: "12" } }, defaultMediaPolicy)).toEqual({
      ok: false,
      error: { code: "NOT_AUDIO", message: "No usable audio stream was found." }
    });
    expect(validateProbe({ streams: [{ codec_type: "audio", codec_name: "aac" }], format: { duration: "0" } }, defaultMediaPolicy)).toEqual({
      ok: false,
      error: { code: "NOT_AUDIO", message: "Audio duration is missing or invalid." }
    });
  });

  test("rejects a kind the policy does not allow", () => {
    expect(validateProbe({
      streams: [{ codec_type: "audio", codec_name: "aac" }, { codec_type: "video", codec_name: "h264" }],
      format: { duration: "12", format_name: "mov,mp4,m4a" }
    }, defaultMediaPolicy)).toEqual({
      ok: false,
      error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "video input is not allowed by the media policy." }
    });
  });

  test("treats attached cover-art video streams as audio", () => {
    expect(validateProbe({
      streams: [
        { codec_type: "audio", codec_name: "mp3" },
        { codec_type: "video", codec_name: "mjpeg", disposition: { attached_pic: 1 } }
      ],
      format: { duration: "30", format_name: "mp3" }
    }, defaultMediaPolicy)).toEqual({
      ok: true,
      probe: { kind: "audio", detected_format: "mp3", audio_codec: "mp3", duration_seconds: 30 }
    });
  });

  test("falls back to the stream duration when format duration is N/A", () => {
    expect(validateProbe({
      streams: [{ codec_type: "audio", codec_name: "aac", duration: "55.5" }],
      format: { duration: "N/A", format_name: "mov,mp4,m4a" }
    }, defaultMediaPolicy)).toEqual({
      ok: true,
      probe: { kind: "audio", detected_format: "mov,mp4,m4a", audio_codec: "aac", duration_seconds: 55.5 }
    });
  });

  test("accepts video input when the policy allows it", () => {
    expect(validateProbe({
      streams: [{ codec_type: "audio", codec_name: "aac" }, { codec_type: "video", codec_name: "h264" }],
      format: { duration: "12", format_name: "mov,mp4,m4a" }
    }, { ...defaultMediaPolicy, allowed_kinds: ["audio", "video"] })).toEqual({
      ok: true,
      probe: { kind: "video", detected_format: "mov,mp4,m4a", audio_codec: "aac", duration_seconds: 12 }
    });
  });

  test("rejects over-duration audio", () => {
    expect(validateProbe({
      streams: [{ codec_type: "audio", codec_name: "aac" }],
      format: { duration: "7201", format_name: "mov,mp4,m4a" }
    }, defaultMediaPolicy)).toEqual({
      ok: false,
      error: { code: "AUDIO_DURATION_TOO_LONG", message: "Media duration exceeds 7200 seconds." }
    });
  });
});

describe("validateMedia", () => {
  test("rejects oversized files before probing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "audioscratch-media-"));
    const file = join(dir, "large.m4a");
    await writeFile(file, Buffer.from("\x00\x00\x00\x18ftypM4A more bytes"));
    await expect(validateMedia(file, { ...defaultMediaPolicy, max_size_bytes: 4 }, {
      runner: async () => {
        throw new Error("should not probe");
      }
    })).resolves.toEqual({
      ok: false,
      error: { code: "FILE_TOO_LARGE", message: "Media file exceeds 4 bytes." }
    });
    await rm(dir, { recursive: true, force: true });
  });

  test("rejects unsupported file signatures before probing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "audioscratch-media-"));
    const file = join(dir, "bad.bin");
    await writeFile(file, Buffer.from("not media"));
    await expect(validateMedia(file, defaultMediaPolicy, {
      runner: async () => {
        throw new Error("should not probe");
      }
    })).resolves.toEqual({
      ok: false,
      error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Unsupported or unrecognized media container." }
    });
    await rm(dir, { recursive: true, force: true });
  });

  test("returns a MediaProbe for a supported file and valid ffprobe output", async () => {
    const dir = await mkdtemp(join(tmpdir(), "audioscratch-media-"));
    const file = join(dir, "meeting.m4a");
    await writeFile(file, Buffer.from("\x00\x00\x00\x18ftypM4A "));
    await expect(validateMedia(file, defaultMediaPolicy, {
      runner: async () => ({
        stdout: JSON.stringify({ streams: [{ codec_type: "audio", codec_name: "aac" }], format: { duration: "42", format_name: "mov,mp4,m4a" } })
      })
    })).resolves.toEqual({
      ok: true,
      probe: { kind: "audio", detected_format: "mov,mp4,m4a", audio_codec: "aac", duration_seconds: 42 }
    });
    await rm(dir, { recursive: true, force: true });
  });
});
