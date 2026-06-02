import asyncio
import json
import os
from pathlib import Path
from typing import Any


MAX_AUDIO_SECONDS = float(os.getenv("MAX_AUDIO_SECONDS", "7200"))


def detect_audio_signature(header: bytes) -> str | None:
    if header.startswith(b"ID3") or header[:2] in {b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"}:
        return "mp3"
    if header.startswith(b"RIFF") and header[8:12] == b"WAVE":
        return "wav"
    if header.startswith(b"fLaC"):
        return "flac"
    if header.startswith(b"OggS"):
        return "ogg"
    if header.startswith(b"\x1a\x45\xdf\xa3"):
        return "webm"
    if len(header) >= 12 and header[4:8] == b"ftyp" and header[8:12] in {b"M4A ", b"isom", b"mp42", b"mp41"}:
        return "m4a"
    return None


async def run_json_command(args: list[str], timeout: float = 120) -> dict[str, Any]:
    process = await asyncio.create_subprocess_exec(
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        process.kill()
        await process.wait()
        raise RuntimeError(f"Command timed out after {timeout:.0f}s: {' '.join(args[:3])}")
    if process.returncode != 0:
        raise RuntimeError(stderr.decode("utf-8", errors="replace"))
    return json.loads(stdout.decode("utf-8"))


async def ffprobe(path: Path) -> dict[str, Any]:
    return await run_json_command(
        [
            "ffprobe",
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(path),
        ]
    )


async def normalize_audio(input_path: Path, output_path: Path, duration_seconds: float) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    timeout = min(1800, max(120, duration_seconds * 2))
    process = await asyncio.create_subprocess_exec(
        "ffmpeg",
        "-hide_banner",
        "-nostdin",
        "-y",
        "-i",
        str(input_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "wav",
        str(output_path),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        _, stderr = await asyncio.wait_for(process.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        process.kill()
        await process.wait()
        output_path.unlink(missing_ok=True)
        raise RuntimeError(f"ffmpeg normalize timed out after {timeout:.0f}s")
    if process.returncode != 0:
        raise RuntimeError(stderr.decode("utf-8", errors="replace"))


def validate_probe(probe: dict[str, Any]) -> tuple[float, str, str]:
    audio_streams = [stream for stream in probe.get("streams", []) if stream.get("codec_type") == "audio"]
    if not audio_streams:
        raise ValueError("NOT_AUDIO")
    duration = float(probe.get("format", {}).get("duration") or audio_streams[0].get("duration") or 0)
    if duration <= 0:
        raise ValueError("NOT_AUDIO")
    if duration > MAX_AUDIO_SECONDS:
        raise ValueError("AUDIO_DURATION_TOO_LONG")
    return duration, probe.get("format", {}).get("format_name", "unknown"), audio_streams[0].get("codec_name", "unknown")
