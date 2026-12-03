"""Exercise WhisperX timeline mapping and equal-length source replacement on a private Studio service."""

import hashlib
import io
import json
import multiprocessing
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen
import wave

import uvicorn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.studio import call


def wav(path, rate, seconds, value):
    with wave.open(str(path), "wb") as f:
        f.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        f.writeframes(value.to_bytes(2, "little", signed=True) * int(seconds * rate))
    return path


def verify(work, url):
    def cli(*args, status=0):
        res = subprocess.run([sys.executable, ROOT / "scripts/studio.py", "--url", url, *args],
                             capture_output=True, check=False, encoding="utf-8", timeout=20)
        assert res.returncode == status, (res.stdout, res.stderr)
        return json.loads(res.stdout)

    api = url + "/api"
    raw = wav(work / "中文原音.wav", 44100, 2, 1000)
    processed = wav(work / "降噪分轨.wav", 48000, 2, 300)
    short = wav(work / "局部.wav", 48000, 1, 300)
    source = call(api + "/assets/path", {
        "path": str(raw), "attribution": {"creator": "fixture", "license": "CC0 1.0"},
    })
    cli("import-asset", str(raw), "--derived-from", source["id"], status=1)
    replacement = cli("import-asset", str(processed), "--derived-from", source["id"])
    assert replacement["attribution"]["derivedFrom"] == source["id"]
    assert replacement["attribution"]["creator"] == "fixture"
    wrong = cli("import-asset", str(short))
    pid = cli("new", "语音工具独立验收")["id"]
    ops = api + "/projects/" + pid + "/ops"
    d = call(ops, {"revision": 0, "ops": [{
        "type": "add", "asset": source["id"], "track": "dialogue", "start": 4800,
        "sourceIn": 12000, "sourceOut": 84000, "fadeIn": 4800, "fadeOut": 7200,
        "gain": -2, "pan": 0.2, "name": "原剪点",
    }]})
    before = call(ops, {"revision": 1, "ops": [{"type": "split", "id": d["clips"][0]["id"], "at": 40800}]})
    left, clip = before["clips"]
    assert clip["sourceIn"] == 48000 and clip["envelope"]

    def preview(revision):
        with urlopen(f"{api}/projects/{pid}/preview?revision={revision}&start=50000&count=1600") as response:
            return response.read()

    rendered_before = preview(before["revision"])

    def word(a, b):
        return {"word": "回声", "start": a, "end": b, "speaker": "A"}

    transcript = {
        "language": "zh", "timeBase": "source_seconds",
        "source": {"sha256": hashlib.sha256(raw.read_bytes()).hexdigest()},
        "segments": [
            {"start": 0, "end": 1, "text": "前一段"},
            {"start": .8, "end": 2, "text": "回声 回声 12", "speaker": "A", "words": [
                word(.9, 1), word(.98, 1.1), word(1.3, 1.6), {"word": "12"},
                word(1.75, 1.8), word(1.7, 1.7),
            ]},
        ],
    }
    src_json, out = work / "transcript.json", work / "clip.json"
    src_json.write_text(json.dumps(transcript), "utf-8")
    cmd = ("map-transcript", pid, clip["id"], str(src_json))
    receipt = cli(*cmd, "--out", str(out))
    assert receipt["revision"] == 2 and receipt["sourceVerified"]
    result = json.loads(out.read_text("utf-8"))
    seg, = result["segments"]
    assert seg["clipped"] and [seg["startSample"], seg["endSample"]] == [40800, 76800]
    assert seg["speaker"] == "A" and seg["sourceText"] == "回声 回声 12"
    assert [w["index"] for w in seg["words"]] == [1, 2, 5]
    assert [(w["startSample"], w["endSample"]) for w in seg["words"]] == [
        (40800, 45600), (55200, 69600), (74400, 74400),
    ]
    assert seg["unplacedWords"] == [{"index": 3, "word": "12"}]
    cli(*cmd, "--out", str(out), status=1)
    transcript["source"]["sha256"] = "f" * 64
    src_json.write_text(json.dumps(transcript), "utf-8")
    cli(*cmd, status=1)
    del transcript["source"]
    src_json.write_text(json.dumps(transcript), "utf-8")
    assert cli(*cmd)["sourceVerified"] is False
    transcript["segments"][1]["words"][1]["start"] = float("nan")
    src_json.write_text(json.dumps(transcript), "utf-8")
    cli(*cmd, status=1)

    replace = ("replace-source", pid, clip["id"])
    cli(*replace, wrong["id"], "--revision", "2", status=1)
    assert cli("read", pid) == before
    after = cli(*replace, replacement["id"], "--revision", "2")["document"]
    assert after["clips"] == [left, {**clip, "asset": replacement["id"]}]
    assert after["assets"][replacement["id"]]["attribution"]["license"] == "CC0 1.0"
    def amplitude(data):
        with wave.open(io.BytesIO(data)) as f:
            return max(abs(v) for v in memoryview(f.readframes(f.getnframes())).cast("h"))

    assert abs(amplitude(preview(3)) / amplitude(rendered_before) - .3) < .01
    conflict = cli(*replace, source["id"], "--revision", "2", status=3)
    assert conflict["currentRevision"] == 3
    restored = cli("undo", pid, "--revision", "3")["document"]
    assert all(restored[k] == before[k] for k in ("clips", "tracks", "assets"))
    assert preview(4) == rendered_before
    assert cli("redo", pid, "--revision", "4")["document"]["clips"] == after["clips"]
    print("Verified source hashes, word clipping, null timing, split envelope, provenance, conflict and atomic undo.")


def serve(directory, listener):
    os.environ["STUDIO_HOME"] = str(directory)
    server = uvicorn.Server(uvicorn.Config("backend.app:app", log_level="warning"))
    server.run(sockets=[listener])


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="studio-speech-") as directory, socket.socket() as listener:
        work = Path(directory)
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        url = f"http://127.0.0.1:{port}"
        # Own the server process directly, including in Windows virtual environments.
        server = multiprocessing.get_context("spawn").Process(target=serve, args=(work / "studio", listener))
        server.start()
        listener.close()
        try:
            for _ in range(150):
                if not server.is_alive():
                    raise RuntimeError("Private test service exited during startup")
                try:
                    if call(url + "/api/health")["app"] == "ai-audio-studio":
                        break
                except OSError:
                    pass
                time.sleep(.1)
            else:
                raise RuntimeError("Private test service did not become ready")
            verify(work, url)
        finally:
            server.terminate()
            server.join(timeout=10)
            if server.is_alive():
                raise RuntimeError("Private test service did not stop")
            server.close()
        with socket.socket() as probe:
            assert probe.connect_ex(("127.0.0.1", port)) != 0, "Private test port still accepts connections"
