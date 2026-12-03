"""Offline regression of the actual cached DeepFilterNet CPU model. See --help."""

import argparse
from array import array
import hashlib
import json
import math
from pathlib import Path
import random
import subprocess
import sys
import tempfile
import wave


TOOL = Path(__file__).resolve().parents[1] / ".agents/skills/deepfilternet/run.py"
RATE = 48_000


def fixture(path, rate, channels):
    """Leading noise, a voiced passage, digital silence and speech up to the final frame."""
    rng = random.Random(139)
    pcm = array("h")
    for i in range(3 * rate + 1):
        t = i / rate
        sample = rng.uniform(-0.019, 0.019)
        if t >= 0.9:
            phase = 2 * math.pi * (134 * t + 3 * t * t)
            sample += (0.05 + 0.035 * math.cos(2 * math.pi * 3 * t)) * (
                math.sin(phase) + 0.42 * math.sin(2 * phase) + 0.18 * math.sin(4 * phase)
            )
        if 1.6 <= t < 2.0:
            sample = 0.0
        pcm.append(round(sample * 32767))
        if channels == 2:
            pcm.append(round(sample * 0.71 * 32767))
    with wave.open(str(path), "wb") as f:
        f.setparams((channels, 2, rate, 0, "NONE", "not compressed"))
        f.writeframes(pcm.tobytes())


def rms(samples):
    return math.sqrt(sum(s * s for s in samples) / len(samples))


def verify(directory, cache, rate, channels):
    source = directory / f"带噪对白-{rate}.wav"
    output = directory / f"enhanced-{rate}.wav"
    fixture(source, rate, channels)
    digest = hashlib.sha256(source.read_bytes()).digest()
    raw = subprocess.check_output(["ffmpeg", "-nostdin", "-v", "error", "-i", str(source),
                                   "-ar", str(RATE), "-f", "s16le", "-"])
    original = array("h")
    original.frombytes(raw)
    cmd = [sys.executable, str(TOOL), "denoise", str(source), "--out", str(output), "--offline"]
    if cache is not None:
        cmd.extend(["--cache-dir", str(cache)])
    report = json.loads(subprocess.check_output(cmd, timeout=60))
    with wave.open(str(output), "rb") as f:
        assert (f.getframerate(), f.getnchannels(), f.getsampwidth()) == (RATE, channels, 2)
        actual = array("h")
        actual.frombytes(f.readframes(f.getnframes()))
        expected = round((3 * rate + 1) * RATE / rate)
        assert f.getnframes() == report["frames"] == report["sourceGridFrames"] == expected
    assert len(original) // channels == report["decodedFrames"]
    assert report["gridAdjustmentFrames"] == report["frames"] - report["decodedFrames"]
    assert abs(report["gridAdjustmentFrames"]) <= 1
    assert hashlib.sha256(source.read_bytes()).digest() == digest

    quiet = slice(RATE // 3 * channels, RATE * 2 // 3 * channels)
    reduction = 20 * math.log10(rms(actual[quiet]) / rms(original[quiet]))
    assert reduction < -3, reduction
    before_gap = round(1.6 * RATE) * channels
    tail = (RATE // 50) * channels
    assert rms(actual[before_gap - tail:before_gap]) > 40 and rms(actual[-tail:]) > 40
    # Native-rate digital silence starts and ends on model hops exactly. Resampled
    # silence has filter ringing at its boundaries, so check its interior in both cases.
    assert not any(actual[round(1.65 * RATE) * channels:round(1.95 * RATE) * channels])
    if rate == RATE:
        assert not any(actual[before_gap:2 * RATE * channels])
        assert report["gridAdjustmentFrames"] == 0
    print(f"{rate} Hz/{channels} ch: {report['decodedFrames']} decoded -> "
          f"{report['frames']} timeline frames, noise {reduction:.2f} dB; "
          "speech before silence and at the end retained")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache-dir", type=Path, help="Alternate cache previously populated using run.py setup.")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="studio-deepfilternet-qa-") as temp:
        verify(Path(temp), args.cache_dir, 48_000, 1)
        verify(Path(temp), args.cache_dir, 44_100, 2)
