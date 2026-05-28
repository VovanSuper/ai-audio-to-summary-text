import os
from typing import Any


def _overlap_seconds(start_a: float, end_a: float, start_b: float, end_b: float) -> float:
    return max(0.0, min(end_a, end_b) - max(start_a, start_b))


def speaker_for_interval(start: float, end: float, turns: list[dict[str, Any]], tolerance_seconds: float = 0.3) -> str:
    best_turn = None
    best_overlap = 0.0
    for turn in turns:
        overlap = _overlap_seconds(start, end, float(turn["start"]), float(turn["end"]))
        if overlap > best_overlap:
            best_overlap = overlap
            best_turn = turn
    if best_turn and best_overlap > 0:
        return str(best_turn["speaker"])

    expanded_start = start - tolerance_seconds
    expanded_end = end + tolerance_seconds
    for turn in turns:
        if _overlap_seconds(expanded_start, expanded_end, float(turn["start"]), float(turn["end"])) > 0:
            return str(turn["speaker"])
    return "UNKNOWN_SPEAKER"


def assign_speakers_to_words(words: list[dict[str, Any]], turns: list[dict[str, Any]]) -> list[dict[str, Any]]:
    assigned: list[dict[str, Any]] = []
    tolerance_seconds = float(os.getenv("DIARIZATION_ALIGNMENT_TOLERANCE_SECONDS", "0.3"))
    for word in words:
        word_start = float(word["start"])
        word_end = float(word["end"])
        assigned.append(
            {
                **word,
                "speaker": speaker_for_interval(word_start, word_end, turns, tolerance_seconds),
            }
        )
    return assigned


def normalize_speaker(raw: str) -> str:
    if raw.startswith("SPEAKER_"):
        return f"Speaker {int(raw.split('_')[-1]) + 1}"
    return raw or "Unknown Speaker"


def group_words_by_speaker(words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    segments: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None
    for word in words:
        speaker = normalize_speaker(str(word.get("speaker") or "UNKNOWN_SPEAKER"))
        text = str(word.get("word") or "").strip()
        if not text:
            continue
        if current and current["speaker"] == speaker:
            current["end_seconds"] = float(word["end"])
            current["text"] = f"{current['text']} {text}"
        else:
            if current:
                segments.append(current)
            current = {
                "speaker": speaker,
                "start_seconds": float(word["start"]),
                "end_seconds": float(word["end"]),
                "text": text,
            }
    if current:
        segments.append(current)
    return segments
