import { execFile } from "node:child_process";
import { mkdir, open, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { defaultMediaPolicy, mediaPolicyFromEnv, type MediaPolicy, type MediaResultMessage } from "@audioscratch/shared/src/contracts";

export { defaultMediaPolicy, mediaPolicyFromEnv };

const execFileAsync = promisify(execFile);
const probeTimeoutMs = 120_000;
const maxSubprocessBufferBytes = 10 * 1024 * 1024;

export type MediaProbe = {
  kind: "audio" | "video";
  detected_format: string;
  audio_codec: string;
  duration_seconds: number;
};

export type MediaValidationCode = "UNSUPPORTED_MEDIA_TYPE" | "FILE_TOO_LARGE" | "NOT_AUDIO" | "AUDIO_DURATION_TOO_LONG" | "MEDIA_PROBE_FAILED";

export type MediaValidationFailure = {
  code: MediaValidationCode;
  message: string;
};

export type ProbeRunner = (
  command: string,
  args: string[],
  options: { timeout: number; maxBuffer: number }
) => Promise<{ stdout: string }>;

export type MediaSubprocessRunner = ProbeRunner;

export function mediaProbeFailure(message: string): MediaValidationFailure {
  return { code: "MEDIA_PROBE_FAILED", message };
}

const defaultProbeRunner: ProbeRunner = async (command, args, options) => {
  const { stdout } = await execFileAsync(command, args, options);
  return { stdout };
};

function isMpegAudioFrameSync(header: Buffer): boolean {
  // MPEG audio frame sync = 11 set bits: byte0 == 0xFF and the top 3 bits of
  // byte1 set. Covers every MPEG-1/2/2.5 layer and CRC variant (0xFFFB, 0xFFFA,
  // 0xFFF3, 0xFFF2, 0xFFE3, ...), not just the handful that were enumerated.
  return header.length >= 2 && header[0] === 0xff && (header[1] & 0xe0) === 0xe0;
}

export function detectMediaSignature(header: Buffer): string | null {
  if (header.subarray(0, 3).equals(Buffer.from("ID3")) || isMpegAudioFrameSync(header)) {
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

export type MediaValidationResult =
  | { ok: true; probe: MediaProbe }
  | { ok: false; error: MediaValidationFailure };

// First finite, positive duration among the candidates. ffprobe emits the
// literal string "N/A" (not null) for missing durations, so `??` is not enough
// — that string must fall through to the next candidate, not become NaN.
function firstUsableDuration(...candidates: unknown[]): number | null {
  for (const candidate of candidates) {
    const value = Number(candidate);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

export function validateProbe(probe: Record<string, any>, policy: MediaPolicy): MediaValidationResult {
  const streams = (probe.streams ?? []) as any[];
  const audioStreams = streams.filter((stream) => stream.codec_type === "audio");
  if (audioStreams.length === 0) {
    return { ok: false, error: { code: "NOT_AUDIO", message: "No usable audio stream was found." } };
  }
  // Cover-art / thumbnails are attached_pic video streams in audio files; they
  // must not promote the input to kind "video".
  const videoStreams = streams.filter((stream) => stream.codec_type === "video" && !stream.disposition?.attached_pic);
  const kind: "audio" | "video" = videoStreams.length > 0 ? "video" : "audio";
  if (!policy.allowed_kinds.includes(kind)) {
    return { ok: false, error: { code: "UNSUPPORTED_MEDIA_TYPE", message: `${kind} input is not allowed by the media policy.` } };
  }
  const duration = firstUsableDuration(probe.format?.duration, audioStreams[0].duration);
  if (duration === null) {
    return { ok: false, error: { code: "NOT_AUDIO", message: "Audio duration is missing or invalid." } };
  }
  if (duration > policy.max_duration_seconds) {
    return { ok: false, error: { code: "AUDIO_DURATION_TOO_LONG", message: `Media duration exceeds ${policy.max_duration_seconds} seconds.` } };
  }
  return {
    ok: true,
    probe: {
      kind,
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
  const file = await stat(inputPath);
  if (file.size > policy.max_size_bytes) {
    return { ok: false, error: { code: "FILE_TOO_LARGE", message: `Media file exceeds ${policy.max_size_bytes} bytes.` } };
  }
  const signature = detectMediaSignature(await readHeader(inputPath));
  if (!signature) {
    return { ok: false, error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Unsupported or unrecognized media container." } };
  }
  try {
    return validateProbe(await ffprobe(inputPath, options.runner), policy);
  } catch (err) {
    return { ok: false, error: err as MediaValidationFailure };
  }
}

export function normalizeTimeoutMs(durationSeconds: number): number {
  return Math.min(1800, Math.max(120, durationSeconds * 2)) * 1000;
}

export async function normalizeAudio(
  inputPath: string,
  outputPath: string,
  probe: MediaProbe,
  policy: MediaPolicy,
  runner: MediaSubprocessRunner = defaultProbeRunner
): Promise<void> {
  await runner("ffmpeg", [
    "-hide_banner",
    "-nostdin",
    "-nostats",
    "-loglevel",
    "error",
    "-y",
    "-i",
    inputPath,
    "-vn",
    "-ac",
    String(policy.target_audio.channels),
    "-ar",
    String(policy.target_audio.sample_rate_hz),
    "-f",
    "wav",
    outputPath
  ], { timeout: normalizeTimeoutMs(probe.duration_seconds), maxBuffer: maxSubprocessBufferBytes });
}

export type WavExtractor = {
  extractWav(inputStorageKey: string, jobId: string, probe: MediaProbe): Promise<string>;
};

export class LocalWavExtractor implements WavExtractor {
  constructor(
    private readonly storageRoot: string,
    private readonly policy: MediaPolicy,
    private readonly runner: MediaSubprocessRunner = defaultProbeRunner
  ) {}

  async extractWav(inputStorageKey: string, jobId: string, probe: MediaProbe): Promise<string> {
    const normalizedKey = `normalized/${jobId}.wav`;
    const inputPath = resolveStoragePath(this.storageRoot, inputStorageKey);
    const normalizedDir = normalizedRoot(this.storageRoot);
    const outputPath = resolveNormalizedPath(this.storageRoot, jobId);
    await mkdir(normalizedDir, { recursive: true });
    await normalizeAudio(inputPath, outputPath, probe, this.policy, this.runner);
    return normalizedKey;
  }
}

export function resolveStoragePath(storageRoot: string, storageKey: string): string {
  return resolveInside(storageRoot, storageKey, "Input storage key resolves outside storage root.");
}

export function resolveNormalizedPath(storageRoot: string, jobId: string): string {
  return resolveInside(normalizedRoot(storageRoot), `${jobId}.wav`, "Job id resolves outside normalized directory.");
}

function normalizedRoot(storageRoot: string): string {
  return join(storageRoot, "normalized");
}

function resolveInside(root: string, child: string, errorMessage: string): string {
  const rootPath = resolve(root);
  const childPath = resolve(rootPath, child);
  const rel = relative(rootPath, childPath);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(errorMessage);
  }
  return childPath;
}

export type CreateMediaResultInput = {
  jobId: string;
  inputStorageKey: string;
  probe: MediaProbe;
  policy: MediaPolicy;
  extractor: WavExtractor;
};

export async function createMediaResult(input: CreateMediaResultInput): Promise<MediaResultMessage> {
  if (!input.policy.allowed_kinds.includes(input.probe.kind)) {
    return rejected("UNSUPPORTED_MEDIA_TYPE", `${input.probe.kind} input is not allowed by MediaPolicy.`);
  }
  if (input.probe.duration_seconds > input.policy.max_duration_seconds) {
    return rejected("AUDIO_DURATION_TOO_LONG", `Media duration exceeds ${input.policy.max_duration_seconds} seconds.`);
  }

  const normalizedStorageKey = await input.extractor.extractWav(input.inputStorageKey, input.jobId, input.probe);
  return {
    type: "media.result",
    status: "ok",
    media: {
      kind: input.probe.kind,
      detected_format: input.probe.detected_format,
      audio_codec: input.probe.audio_codec,
      duration_seconds: input.probe.duration_seconds,
      normalized_storage_key: normalizedStorageKey
    },
    warnings: []
  };
}

function rejected(code: string, message: string): MediaResultMessage {
  return {
    type: "media.result",
    status: "rejected",
    error: { code, message, transient: false },
    warnings: []
  };
}
