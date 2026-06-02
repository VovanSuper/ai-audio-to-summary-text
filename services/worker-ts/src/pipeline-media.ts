import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const maxAudioSeconds = Number(process.env.MAX_AUDIO_SECONDS ?? 7200);
const probeTimeoutMs = 120_000;
const maxSubprocessBufferBytes = 10 * 1024 * 1024;

export function detectAudioSignature(header: Buffer): string | null {
  if (header.subarray(0, 3).equals(Buffer.from("ID3")) || ["fffb", "fff3", "fff2"].includes(header.subarray(0, 2).toString("hex"))) {
    return "mp3";
  }
  if (header.subarray(0, 4).equals(Buffer.from("RIFF")) && header.subarray(8, 12).equals(Buffer.from("WAVE"))) {
    return "wav";
  }
  if (header.subarray(0, 4).equals(Buffer.from("fLaC"))) return "flac";
  if (header.subarray(0, 4).equals(Buffer.from("OggS"))) return "ogg";
  if (header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return "webm";
  if (header.length >= 12 && header.subarray(4, 8).equals(Buffer.from("ftyp"))) {
    const brand = header.subarray(8, 12).toString("latin1");
    if (["M4A ", "isom", "mp42", "mp41"].includes(brand)) return "m4a";
  }
  return null;
}

export async function ffprobe(inputPath: string): Promise<Record<string, any>> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    inputPath
  ], { timeout: probeTimeoutMs, maxBuffer: maxSubprocessBufferBytes });
  return JSON.parse(stdout);
}

export function validateProbe(probe: Record<string, any>): { duration: number; detectedFormat: string; codec: string } {
  const audioStreams = (probe.streams ?? []).filter((stream: any) => stream.codec_type === "audio");
  if (audioStreams.length === 0) throw new Error("NOT_AUDIO");
  const duration = Number(probe.format?.duration ?? audioStreams[0].duration ?? 0);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("NOT_AUDIO");
  if (duration > maxAudioSeconds) throw new Error("AUDIO_DURATION_TOO_LONG");
  return {
    duration,
    detectedFormat: probe.format?.format_name ?? "unknown",
    codec: audioStreams[0].codec_name ?? "unknown"
  };
}

function normalizeTimeoutMs(durationSeconds: number): number {
  return Math.min(1800, Math.max(120, durationSeconds * 2)) * 1000;
}

export async function normalizeAudio(inputPath: string, outputPath: string, durationSeconds: number): Promise<void> {
  await execFileAsync("ffmpeg", [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-i",
    inputPath,
    "-vn",
    "-ac",
    "1",
    "-ar",
    "16000",
    "-f",
    "wav",
    outputPath
  ], { timeout: normalizeTimeoutMs(durationSeconds), maxBuffer: maxSubprocessBufferBytes });
}
