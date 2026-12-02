"""Validate the browser's downloads, including actual decoded PCM and OTIO references."""

import io
import json
import subprocess
import wave
import zipfile
from pathlib import Path

import numpy as np
import opentimelineio as otio

out = Path("test-results")
report = json.loads((out / "acceptance.json").read_text("utf8"))
files = {key: Path(value) for key, value in report["exports"].items()}


def ffprobe(file):
    return json.loads(
        subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(file)]
        )
    )["streams"]


def decode(file):
    return np.frombuffer(
        subprocess.check_output(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                str(file),
                "-map",
                "0:a:0",
                "-f",
                "f32le",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-",
            ]
        ),
        "<f4",
    ).reshape(-1, 2)


def wav_info(file):
    with wave.open(file, "rb") as wav:
        return dict(
            samples=wav.getnframes(),
            rate=wav.getframerate(),
            channels=wav.getnchannels(),
            bits=8 * wav.getsampwidth(),
        )


results = {}
expected = report["realSamples"]
results["wav"] = wav_info(str(files["recording-mix"]))
assert results["wav"] == dict(samples=expected, rate=48000, channels=2, bits=24)
for key in ("recording-mix", "recording-mp3"):
    info = ffprobe(files[key])[0]
    pcm = decode(files[key])
    assert len(pcm) == expected and np.max(np.abs(pcm)) > 0.01
    results[key] = dict(
        codec=info["codec_name"],
        decodedSamples=len(pcm),
        duration=info["duration"],
        peak=round(float(np.max(np.abs(pcm))), 5),
    )

with zipfile.ZipFile(files["recording-stems"]) as z:
    stems = {name: wav_info(io.BytesIO(z.read(name))) for name in z.namelist()}
    assert set(stems) == {
        "01_对白.wav",
        "02_环境音.wav",
        "03_拟音.wav",
        "04_特效.wav",
        "05_BGM.wav",
    } and all(x["samples"] == expected for x in stems.values())

    def pcm24(name):
        with wave.open(io.BytesIO(z.read(name)), "rb") as wav:
            b = (
                np.frombuffer(wav.readframes(expected), np.uint8)
                .reshape(-1, 3)
                .astype(np.int32)
            )
            v = (b[:, 0] << 8) + (b[:, 1] << 16) + (b[:, 2] << 24)
            return v.reshape(-1, 2) / 2147483648

    mix = decode(files["recording-mix"])
    summed = sum(pcm24(name) for name in stems)
    err = float(np.abs(mix - summed).max())
    assert err < 3 / 8388607
    results["stems"] = {"tracks": stems, "maxSummationError": err}

tl = otio.adapters.read_from_file(str(files["recording-edit"]))
clips = list(tl.find_clips())
assert len(tl.tracks) == 5 and len(clips) == 2
dialog = next(c for c in clips if c.metadata["aiAudioStudio"]["track"] == "dialogue")
assert dialog.source_range.start_time.value == report["manual"]["sourceIn"]
assert dialog.range_in_parent().start_time.value == report["manual"]["to"]
assert dialog.metadata["aiAudioStudio"]["fadeOut"] == 5760
assert all(c.media_reference.target_url.startswith("file:") for c in clips)
results["otio"] = dict(
    trackNames=[t.name for t in tl.tracks],
    clipCount=len(clips),
    timelineRate=dialog.source_range.start_time.rate,
    dialogueStart=dialog.range_in_parent().start_time.value,
    fadeOutSamples=5760,
)

results["browser"] = {
    k: report[k]
    for k in (
        "rawBytes",
        "manual",
        "conflict",
        "loop",
        "steps",
        "errors",
    )
}
Path("test-results/verification.json").write_text(
    json.dumps(results, indent=2, ensure_ascii=False), encoding="utf8"
)
print(json.dumps(results, indent=2, ensure_ascii=True))
