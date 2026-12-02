# What every scripts/tts/<model>.py shares: the resume rule and the mp3 writer.
import json, subprocess
from pathlib import Path

import numpy as np


# The rows of `pending_path` without an <audioKey>.mp3 in `out` (created), so a rerun resumes.
def todo_rows(pending_path, out, label):
    rows = json.loads(Path(pending_path).read_text())
    out.mkdir(parents=True, exist_ok=True)
    todo = [row for row in rows if not (out / f"{row['audioKey']}.mp3").exists()]
    print(f"{label}: {len(rows) - len(todo)} done, {len(todo)} to go", flush=True)
    return todo


# A float wave (peak-limited to ±1) as a 64 kb/s mp3 at `path`, encoded under a temporary name, so
# an interrupted run leaves no truncated mp3 that a rerun would skip.
def write_mp3(wave, sr, path):
    pcm = (wave / max(1.0, float(np.abs(wave).max())) * 32767).astype("<i2").tobytes()
    part = path.with_suffix(".part.mp3")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "s16le", "-ar", str(sr), "-ac", "1", "-i", "-", "-b:a", "64k", str(part)], input=pcm, check=True)
    part.rename(path)
