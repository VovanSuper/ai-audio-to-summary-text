# T08 Media Validation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `media-ts` validation for media signatures and bounded `ffprobe` probing, returning stable rejection codes before downstream model work.

**Architecture:** Keep `media-ts/src/media.ts` as the service-owned media validation boundary. Add pure validation functions plus an injectable subprocess runner so tests do not require FFmpeg. Leave Redis consume-loop wiring and WAV normalization for T09/T11.

**Tech Stack:** TypeScript, Node `fs/promises`, Node `child_process.execFile`, Vitest, shared `MediaPolicy` and `MediaResultMessage` contracts.

---

## File Structure

- Modify `services/media-ts/src/media.ts`: add signature detection, `ffprobe`, probe validation, and `validateMedia`.
- Create `services/media-ts/test/media-validation.test.ts`: regression tests for signatures, probe failures, subprocess options, and temp-file validation.
- Modify `docs/SPRINT_IMPLEMENTATION_PLAN.md`: mark T08 validation primitives as implemented if verification passes.

## Task 1: Signature Detection

**Files:**
- Modify: `services/media-ts/src/media.ts`
- Create: `services/media-ts/test/media-validation.test.ts`

- [ ] **Step 1: Write the failing signature tests**

Add this test block to `services/media-ts/test/media-validation.test.ts`:

```ts
import { describe, expect, test } from "vitest";

import { detectMediaSignature } from "../src/media.js";

describe("detectMediaSignature", () => {
  test.each([
    ["mp3-id3", Buffer.from("ID3\x04\x00\x00"), "mp3"],
    ["mp3-frame", Buffer.from([0xff, 0xfb, 0x90, 0x64]), "mp3"],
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
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run: `npm test -w services/media-ts -- test/media-validation.test.ts -t detectMediaSignature`

Expected: FAIL because `detectMediaSignature` is not exported.

- [ ] **Step 3: Implement minimal signature detection**

Add this export to `services/media-ts/src/media.ts`:

```ts
export function detectMediaSignature(header: Buffer): string | null {
  if (header.subarray(0, 3).equals(Buffer.from("ID3")) || ["fffb", "fff3", "fff2"].includes(header.subarray(0, 2).toString("hex"))) {
    return "mp3";
  }
  if (header.subarray(0, 4).equals(Buffer.from("RIFF")) && header.subarray(8, 12).equals(Buffer.from("WAVE"))) return "wav";
  if (header.subarray(0, 4).equals(Buffer.from("fLaC"))) return "flac";
  if (header.subarray(0, 4).equals(Buffer.from("OggS"))) return "ogg";
  if (header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return "webm";
  if (header.length >= 12 && header.subarray(4, 8).equals(Buffer.from("ftyp"))) {
    const brand = header.subarray(8, 12).toString("latin1");
    if (["M4A ", "isom", "mp42", "mp41"].includes(brand)) return "m4a";
  }
  return null;
}
```

- [ ] **Step 4: Run the focused test and verify it passes**

Run: `npm test -w services/media-ts -- test/media-validation.test.ts -t detectMediaSignature`

Expected: PASS.

## Task 2: Bounded ffprobe Runner

**Files:**
- Modify: `services/media-ts/src/media.ts`
- Modify: `services/media-ts/test/media-validation.test.ts`

- [ ] **Step 1: Write the failing ffprobe tests**

Append these tests:

```ts
import type { ExecFileException } from "node:child_process";

import { ffprobe, mediaProbeFailure } from "../src/media.js";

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
      throw new Error("spawn failed") as ExecFileException;
    })).rejects.toMatchObject(mediaProbeFailure("spawn failed"));

    await expect(ffprobe("bad.bin", async () => ({ stdout: "not json" }))).rejects.toMatchObject(mediaProbeFailure("Invalid ffprobe JSON output."));
  });
});
```

- [ ] **Step 2: Run focused test and verify it fails**

Run: `npm test -w services/media-ts -- test/media-validation.test.ts -t ffprobe`

Expected: FAIL because `ffprobe` and `mediaProbeFailure` are missing.

- [ ] **Step 3: Implement minimal `ffprobe`**

Add imports and exports in `services/media-ts/src/media.ts`:

```ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const probeTimeoutMs = 120_000;
const maxSubprocessBufferBytes = 10 * 1024 * 1024;

export type MediaValidationCode = "UNSUPPORTED_MEDIA_TYPE" | "NOT_AUDIO" | "AUDIO_DURATION_TOO_LONG" | "MEDIA_PROBE_FAILED";

export type MediaValidationFailure = {
  code: MediaValidationCode;
  message: string;
};

export type ProbeRunner = (
  command: string,
  args: string[],
  options: { timeout: number; maxBuffer: number }
) => Promise<{ stdout: string }>;

export function mediaProbeFailure(message: string): MediaValidationFailure {
  return { code: "MEDIA_PROBE_FAILED", message };
}

const defaultProbeRunner: ProbeRunner = async (command, args, options) => {
  const { stdout } = await execFileAsync(command, args, options);
  return { stdout };
};

export async function ffprobe(inputPath: string, runner: ProbeRunner = defaultProbeRunner): Promise<Record<string, any>> {
  try {
    const { stdout } = await runner("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", inputPath], {
      timeout: probeTimeoutMs,
      maxBuffer: maxSubprocessBufferBytes
    });
    return JSON.parse(stdout);
  } catch (err) {
    if (err instanceof SyntaxError) throw mediaProbeFailure("Invalid ffprobe JSON output.");
    throw mediaProbeFailure(err instanceof Error ? err.message : String(err));
  }
}
```

- [ ] **Step 4: Run focused test and verify it passes**

Run: `npm test -w services/media-ts -- test/media-validation.test.ts -t ffprobe`

Expected: PASS.

## Task 3: Probe Validation And File-Level Validation

**Files:**
- Modify: `services/media-ts/src/media.ts`
- Modify: `services/media-ts/test/media-validation.test.ts`

- [ ] **Step 1: Write failing validation tests**

Append tests for `validateProbe` and `validateMedia`:

```ts
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { defaultMediaPolicy, validateMedia, validateProbe } from "../src/media.js";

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
```

- [ ] **Step 2: Run focused validation tests and verify they fail**

Run: `npm test -w services/media-ts -- test/media-validation.test.ts -t "validateProbe|validateMedia"`

Expected: FAIL because `validateProbe` and `validateMedia` are missing.

- [ ] **Step 3: Implement validation functions**

Add to `services/media-ts/src/media.ts`:

```ts
import { open } from "node:fs/promises";

export type MediaValidationResult =
  | { ok: true; probe: MediaProbe }
  | { ok: false; error: MediaValidationFailure };

export function validateProbe(probe: Record<string, any>, policy: MediaPolicy): MediaValidationResult {
  const audioStreams = (probe.streams ?? []).filter((stream: any) => stream.codec_type === "audio");
  if (audioStreams.length === 0) {
    return { ok: false, error: { code: "NOT_AUDIO", message: "No usable audio stream was found." } };
  }
  const duration = Number(probe.format?.duration ?? audioStreams[0].duration ?? 0);
  if (!Number.isFinite(duration) || duration <= 0) {
    return { ok: false, error: { code: "NOT_AUDIO", message: "Audio duration is missing or invalid." } };
  }
  if (duration > policy.max_duration_seconds) {
    return { ok: false, error: { code: "AUDIO_DURATION_TOO_LONG", message: `Media duration exceeds ${policy.max_duration_seconds} seconds.` } };
  }
  return {
    ok: true,
    probe: {
      kind: "audio",
      detected_format: probe.format?.format_name ?? "unknown",
      audio_codec: audioStreams[0].codec_name ?? "unknown",
      duration_seconds: duration
    }
  };
}

async function readHeader(inputPath: string): Promise<Buffer> {
  const file = await open(inputPath, "r");
  try {
    const header = Buffer.alloc(64);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    return header.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

export async function validateMedia(
  inputPath: string,
  policy: MediaPolicy,
  options: { runner?: ProbeRunner } = {}
): Promise<MediaValidationResult> {
  const signature = detectMediaSignature(await readHeader(inputPath));
  if (!signature) {
    return { ok: false, error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Unsupported or unrecognized media container." } };
  }
  try {
    return validateProbe(await ffprobe(inputPath, options.runner), policy);
  } catch (err) {
    const error = err as MediaValidationFailure;
    return { ok: false, error };
  }
}
```

- [ ] **Step 4: Run all media-ts tests and typecheck**

Run:

```bash
npm test -w services/media-ts
npm run typecheck -w services/media-ts
```

Expected: all tests pass and typecheck exits 0.

## Task 4: Docs, Graph, And Final Verification

**Files:**
- Modify: `docs/SPRINT_IMPLEMENTATION_PLAN.md`
- Modify: `graphify-out/*` through `graphify update .`

- [ ] **Step 1: Update sprint documentation**

In `docs/SPRINT_IMPLEMENTATION_PLAN.md`, add a short T08 note after the T10 note:

```md
## Implemented T08 - Media validation primitives

- `services/media-ts/src/media.ts` now owns signature detection, bounded `ffprobe` probing, probe normalization, and stable validation failure codes.
- Validation rejects unknown containers, no-audio/corrupt probes, and over-duration media before extraction or model work.
- Verification: `media-ts` vitest and typecheck pass.
```

- [ ] **Step 2: Update graphify graph**

Run: `graphify update .`

Expected: exits 0 and updates `graphify-out`.

- [ ] **Step 3: Final verification**

Run:

```bash
git diff --check
npm test -w services/media-ts
npm run typecheck -w services/media-ts
npm test -w packages/shared
npm run typecheck -w packages/shared
```

Expected: all commands exit 0.

- [ ] **Step 4: Commit**

Run:

```bash
git add services/media-ts/src/media.ts services/media-ts/test/media-validation.test.ts docs/SPRINT_IMPLEMENTATION_PLAN.md graphify-out
git commit -m "feat(media): add validation primitives"
```
