"""Exercise the built UI, CLI and exports on a new project in the supplied Studio instance."""

import argparse
import hashlib
import io
import json
import subprocess
import sys
import wave
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import opentimelineio as otio

ROOT = Path(__file__).resolve().parents[1]
RATE = 48000
sys.path.insert(0, str(ROOT))
from scripts.studio import ApiError, call


def pcm(source):
    with wave.open(source, "rb") as f:
        assert (f.getframerate(), f.getnchannels(), f.getsampwidth()) == (RATE, 2, 3)
        return f.readframes(f.getnframes())


def with_gap(data, at, length):
    # 24-bit stereo PCM has six bytes per sample frame.
    return data[:at * 6] + bytes(length * 6) + data[at * 6:]


def verify_clips(before, after, at, length):
    pieces = iter(after)
    for original in before:
        left = next(pieces)
        start = original["start"]
        cut = original["sourceIn"] + at - start
        if start >= at:
            assert left == {**original, "start": start + length}
        elif cut >= original["sourceOut"]:
            assert left == original
        else:
            env = original.get("envelope") or [
                original[k] for k in ("sourceIn", "sourceOut", "fadeIn", "fadeOut")
            ]
            right = next(pieces)
            assert left == {**original, "sourceOut": cut, "envelope": env}
            assert right == {**original, "id": right["id"], "start": at + length,
                             "sourceIn": cut, "envelope": env}
    assert next(pieces, None) is None
    assert len({c["id"] for c in after}) == len(after)


def verify_otio(file, doc, total):
    timeline = otio.adapters.read_from_file(file)
    assert timeline.duration().rescaled_to(RATE).value == total
    expected = {c["id"]: c for c in doc["clips"]}
    for track in timeline.tracks:
        for clip in track.find_clips():
            c = expected.pop(clip.metadata["aiAudioStudio"]["id"])
            assert track.metadata["aiAudioStudio"]["id"] == c["track"]
            assert clip.name == c["name"] and clip.range_in_parent().start_time.value == c["start"]
            assert clip.source_range.start_time.value == c["sourceIn"]
            assert clip.source_range.duration.value == c["sourceOut"] - c["sourceIn"]
    assert not expected
    return len(timeline.tracks)


def verify(url):
    def cli(*args, status=0):
        result = subprocess.run([sys.executable, ROOT / "scripts/studio.py", "--url", url, *map(str, args)],
                                capture_output=True, encoding="utf8", timeout=120)
        assert result.returncode == status, (result.stdout, result.stderr)
        return json.loads(result.stdout)

    assert "insert-gap" in cli("skills")["editTypes"]
    pid = cli("new", "插入空白 · 七轨验收")["id"]
    output = ROOT / "test-results" / ("insert-gap-" + pid)
    output.mkdir(parents=True)
    source = output / "source.wav"
    # A non-repeating 44.1 kHz signal exposes off-by-one cuts or a restarted fade.
    samples = np.random.default_rng(31).integers(-1800, 1800, 44100 * 8, dtype="int16")
    with wave.open(str(source), "wb") as f:
        f.setparams((1, 2, 44100, 0, "NONE", "not compressed"))
        f.writeframes(samples.astype("<i2").tobytes())
    source_hash = hashlib.sha256(source.read_bytes()).hexdigest()
    asset = cli("import-asset", source)["id"]
    ops = [
        {"type": "track.add", "role": "ambience", "name": "房间 B", "id": "room2"},
        {"type": "track.add", "role": "dialogue", "name": "对白 B", "id": "voice2"},
        {"type": "track", "id": "room2", "set": {"muted": True}},
    ]
    for track in ("dialogue", "ambience", "foley", "sfx", "voice2"):
        ops.append({"type": "track", "id": track, "set": {"solo": True}})

    def add(track, name, start, length, **extra):
        source_in = 7513
        ops.append(dict(type="add", asset=asset, track=track, name=name,
                        start=round(start * RATE), sourceIn=source_in,
                        sourceOut=source_in + round(length * RATE), **extra))

    add("foley", "前段", 0.25, 0.25)
    add("dialogue", "上一句", 0, 2)
    add("dialogue", "同点起句", 2, 0.75)
    add("ambience", "长背景", 0, 5, gain=-3, fadeIn=3 * RATE)
    add("ambience", "重叠背景", 1, 2.5, fadeOut=2 * RATE)
    add("sfx", "提示音", 3.5, 0.25)
    add("voice2", "后续对白", 3.75, 1)
    add("bgm", "音乐", 0.5, 4)
    add("room2", "静音底声", 1.25, 3)
    initial = call(f"{url}/api/projects/{pid}/ops", {"revision": 0, "ops": ops})

    def render(kind, revision, project=pid):
        return cli("render", project, kind, "--revision", revision, "--wait")["file"]

    original = pcm(render("wav", 1))
    original_stems = render("stems", 1)
    project_url = f"{url}/?project={pid}"
    run = subprocess.run(["node", ROOT / "tests/insert_gap.mjs", project_url, output],
                         cwd=ROOT, capture_output=True, encoding="utf8", timeout=120)
    assert run.returncode == 0, run.stderr
    ui = json.loads(run.stdout)
    doc = cli("read", pid)
    assert doc["revision"] == 6 and doc["tracks"] == initial["tracks"]
    assert ui["undone"]["clips"] == initial["clips"]
    assert doc["clips"] == ui["inserted"]["clips"]
    verify_clips(initial["clips"], doc["clips"], 2 * RATE, 2 * RATE)
    verify_clips(doc["clips"], ui["quarter"]["clips"], 3 * RATE, RATE // 4)
    master_file = render("wav", 6)
    master = pcm(master_file)
    assert len(original) == 5 * RATE * 6 and any(original[:2 * RATE * 6]) and any(original[2 * RATE * 6:])
    assert master == with_gap(original, 2 * RATE, 2 * RATE)
    stems_file = render("stems", 6)
    with zipfile.ZipFile(original_stems) as a, zipfile.ZipFile(stems_file) as b:
        assert a.namelist() == b.namelist() and len(a.namelist()) == 7
        for name in a.namelist():
            assert pcm(io.BytesIO(b.read(name))) == with_gap(pcm(io.BytesIO(a.read(name))), 2 * RATE, 2 * RATE)
    otio_file = render("otio", 6)
    lanes = verify_otio(otio_file, doc, 7 * RATE)
    assert lanes == 8

    def gap(at, seconds, revision, **kwargs):
        return cli("insert-gap", pid, "--at", at, "--seconds", seconds, "--revision", revision, **kwargs)

    for length in ("0", "-0.25", "nan", "0.000001"):
        gap(2, length, 6, status=1)
    assert gap(2, 2, 4, status=3)["currentRevision"] == 6
    assert cli("read", pid) == doc
    head = gap(0, 0.25, 6)["document"]
    verify_clips(doc["clips"], head["clips"], 0, RATE // 4)
    assert pcm(render("wav", 7)) == with_gap(master, 0, RATE // 4)
    assert cli("undo", pid, "--revision", 7)["document"]["clips"] == doc["clips"]
    tail = gap(7, 0.25, 8)["document"]
    assert tail["minimumDuration"] == 348000 and tail["clips"] == doc["clips"]
    backup = output / "timeline.json"
    cli("save", pid, "--out", backup)
    restored = cli("open", backup)
    assert restored["minimumDuration"] == 348000 and restored["clips"] == tail["clips"]
    assert pcm(render("wav", 0, restored["id"])) == master + bytes(12000 * 6)
    verify_otio(render("otio", 0, restored["id"]), restored, 348000)
    with zipfile.ZipFile(stems_file) as a, zipfile.ZipFile(render("stems", 0, restored["id"])) as b:
        for name in a.namelist():
            assert pcm(io.BytesIO(b.read(name))) == pcm(io.BytesIO(a.read(name))) + bytes(12000 * 6)
    assert cli("undo", pid, "--revision", 9)["document"]["minimumDuration"] == 0
    assert cli("redo", pid, "--revision", 10)["document"]["minimumDuration"] == 348000

    # Concurrent edits to the restored copy split already-split backgrounds and move its silent end.
    def race(_):
        try:
            call(f"{url}/api/projects/{restored['id']}/ops", {
                "revision": 0, "ops": [{"type": "insert-gap", "at": 204001, "duration": 1}],
            })
            return 200
        except ApiError as exc:
            assert exc.payload["currentRevision"] == 1
            return exc.payload["status"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(race, range(2))) == [200, 409]
    raced = cli("read", restored["id"])
    assert raced["revision"] == 1 and raced["minimumDuration"] == 348001
    verify_clips(restored["clips"], raced["clips"], 204001, 1)
    assert hashlib.sha256(source.read_bytes()).hexdigest() == source_hash

    report = dict(project=project_url, revision=11, framesBefore=240000, framesAfter=336000,
                  silentInterval=[96000, 192000], matchedStems=7, otioLanes=lanes,
                  reopenedTailFrames=348000, concurrentStatuses=[200, 409],
                  sourceSHA256=source_hash, exportRevision=6, master=master_file, stems=stems_file, otio=otio_file)
    (output / "results.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), "utf8")
    print(json.dumps({**report, "evidence": str(output)}, ensure_ascii=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True, help="URL of a running, built Studio with Chrome installed")
    verify(parser.parse_args().url.rstrip("/"))
