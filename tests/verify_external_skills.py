"""Offline integration check for the three bundled external skills."""

import hashlib
import json
import math
import os
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILLS = ROOT / ".agents" / "skills"
sys.path.insert(0, str(ROOT))
from scripts.studio import free_audio_credit


def rms(path):
    with wave.open(str(path), "rb") as wav:
        assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (48000, 1, 2)
        assert wav.getnframes() == 48000
        pcm = wav.readframes(wav.getnframes())
    return math.sqrt(sum(x * x for (x,) in struct.iter_unpack("<h", pcm)) / 48000)


def verify(work):
    def run(*args):
        return subprocess.run(
            args, cwd=work, check=True, stdout=subprocess.PIPE, text=True,
            encoding="utf8", timeout=120,
            env={**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1",
                 "FFMPEG_SKILL_USAGE_LOG": "0"},
        ).stdout

    source = work / "原音.wav"
    run("ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "sine=frequency=440:sample_rate=48000:duration=2", "-c:a", "pcm_s16le", source)
    digest = hashlib.sha256(source.read_bytes()).digest()
    cut = work / "cut.wav"
    run(sys.executable, SKILLS / "ffmpeg-skill/scripts/cut.py", source,
        "--start", "0.25", "--end", "1.25", "--accurate", "-o", cut, "--json")
    before = rms(cut)

    project = {
        "project_id": "gain-test",
        "sources": [{"source_id": "mic", "path": cut.name}],
        "tracks": [{"track_id": "voice", "source_id": "mic"}],
        "operations": [{"op_id": "quiet", "type": "GAIN", "inputs": ["track:voice"],
                        "parameters": {"gain_db": -6}}],
        "outputs": [{"output_id": "mix", "operation": "op:quiet", "path": "mix.wav", "format": "wav"}],
    }
    request = work / "post.json"
    request.write_text(json.dumps({"schema": "audio-production/request@1", "project": project}), "utf8")
    result = run(sys.executable, SKILLS / "audio-production-skill/run.py",
                 "run", request, "--workspace", work, "--json")
    assert json.loads(result)["ok"]
    gain = 20 * math.log10(rms(work / "mix.wav") / before)
    assert abs(gain + 6) < 0.02, gain

    entry = {
        "id": "00000000-0000-4000-8000-000000000001",
        "file": source.name, "title": "Regression tone", "creator": "Test fixture",
        "license": "by", "licenseVersion": "4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
        "landingUrl": "https://example.invalid/test-tone",
        "attribution": "Regression tone by Test fixture (CC BY 4.0)",
    }
    (work / ".free-audio-manifest.json").write_text(json.dumps([entry]), "utf8")
    run("node", SKILLS / "free-audio/scripts/audio.mjs", "credits", "--out", work)
    credits = (work / "CREDITS.md").read_text("utf8")
    credit = free_audio_credit(source)
    assert source.name in credits and credit["credit"] == entry["attribution"] and credit["credit"] in credits
    assert credit["source"] == entry["landingUrl"] and credit["source"] in credits
    assert credit["creator"] == entry["creator"] and credit["license"] == "by 4.0"
    assert credit["licenseUrl"] == entry["licenseUrl"]
    assert hashlib.sha256(source.read_bytes()).digest() == digest
    print(f"Verified 48000 cut frames, {gain:.3f} dB gain and matching offline credits.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="studio-skills-") as temp:
        verify(Path(temp))
