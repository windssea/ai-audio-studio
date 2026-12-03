"""The preview and all audio deliverables use the same bounded, sample-clock mixer."""

import json
import math
import re
import wave
import zipfile
from pathlib import Path

import numpy as np
import opentimelineio as otio
from pedalboard import Gain

from .media import FF, cache_lock, run
from .store import RATE, ROOT, docpath, duration, end, uid

BLOCK = RATE * 8
DUCK_BLOCK = 480
DUCK_HISTORY = 25


def source(doc, c):
    return (docpath(doc["id"]).parent / doc["assets"][c["asset"]]["path"]).resolve()


def processed(doc, c):
    p = source(doc, c)
    if not c["denoise"]:
        return p
    out = ROOT / "cache" / (c["asset"] + "-denoise.flac")
    with cache_lock(str(out)):
        if not out.exists():
            tmp = out.with_suffix(".partial.flac")
            run(
                FF
                + [
                    "-i",
                    p,
                    "-map",
                    "0:a:0",
                    "-af",
                    "afftdn=nr=12:nf=-50:tn=1",
                    "-ar",
                    str(RATE),
                    "-c:a",
                    "flac",
                    tmp,
                ]
            )
            tmp.replace(out)
    return out


def normalization(c, p):
    # Integrated loudness with a true-peak ceiling. Measurements survive reopening.
    span = c.get("envelope") or (c["sourceIn"], c["sourceOut"])
    key = f"{c['asset']}-{int(c['denoise'])}-{span[0]}-{span[1]}-lufs.json"
    dest = ROOT / "cache" / key
    with cache_lock(str(dest)):
        if not dest.exists():
            import subprocess
            from .media import FLAGS

            args = [
                "ffmpeg",
                "-hide_banner",
                "-nostdin",
                "-ss",
                str(span[0] / RATE),
                "-t",
                str((span[1] - span[0]) / RATE),
                "-i",
                str(p),
                "-map",
                "0:a:0",
                "-af",
                "loudnorm=I=-16:TP=-1:print_format=json",
                "-f",
                "null",
                "-",
            ]
            r = subprocess.run(args, capture_output=True, creationflags=FLAGS)
            matches = re.findall(
                r'\{[^{}]*"input_i"[^{}]*\}', r.stderr.decode(errors="replace"), re.S
            )
            if r.returncode or not matches:
                raise ValueError("无法测量响度")
            stats = json.loads(matches[-1])
            level, peak = float(stats["input_i"]), float(stats["input_tp"])
            gain = (
                min(-16 - level, -1 - peak)
                if math.isfinite(level) and math.isfinite(peak)
                else 0
            )
            dest.write_text(json.dumps(gain))
        return float(dest.read_text())


def segment(doc, c, start, stop, track, raw):
    src = c["sourceIn"] + start - c["start"]
    count = stop - start
    p = source(doc, c) if raw else processed(doc, c)
    offset = 0
    if not raw and c.get("asmr") and c["asmr"].get("enabled"):
        from .asmr import processed_asmr_file

        p, offset = processed_asmr_file(doc, c, p)
    local_src = max(0, src - offset)
    # Start resampling on a whole-second boundary. Preroll provides decoder/FIR
    # history and keeps arbitrary seek points on the same 48 kHz sample grid.
    seek = max(0, (local_src - RATE // 8) // RATE)
    skip = local_src - seek * RATE
    filt = f"aresample={RATE},atrim=start_sample={skip}:end_sample={skip + count},asetpts=PTS-STARTPTS"
    data = run(
        FF
        + [
            "-ss",
            str(seek),
            "-i",
            p,
            "-map",
            "0:a:0",
            "-af",
            filt,
            "-ar",
            str(RATE),
            "-ac",
            "2",
            "-f",
            "f32le",
            "pipe:1",
        ]
    )
    stereo = np.frombuffer(data, dtype="<f4").reshape(-1, 2)[:count].copy()
    if raw or not len(stereo):
        return stereo
    gain = c["gain"] + track["gain"] + (normalization(c, p) if c["normalize"] else 0)
    if gain:
        stereo = Gain(gain_db=float(gain))(np.ascontiguousarray(stereo.T), RATE).T
    pan = np.clip(c["pan"] + track["pan"], -1, 1)
    if pan:
        stereo *= np.array([min(1, 1 - pan), min(1, 1 + pan)], dtype=np.float32)
    first, last, fi, fo = c.get("envelope") or (
        c["sourceIn"],
        c["sourceOut"],
        c["fadeIn"],
        c["fadeOut"],
    )
    if fi or fo:
        pos = np.arange(src, src + len(stereo))
        env = np.ones(len(pos))
        if fi:
            env *= np.clip((pos - first) / fi, 0, 1)
        if fo:
            env *= np.clip((last - 1 - pos) / fo, 0, 1)
        stereo *= env[:, None]
    return stereo


def mix(doc, start, count, stem=None, original=None):
    # Absolute 10 ms analysis blocks and finite lookback keep seeks and export identical.
    begin = max(0, (start // DUCK_BLOCK - DUCK_HISTORY) * DUCK_BLOCK)
    stop = math.ceil((start + count) / DUCK_BLOCK) * DUCK_BLOCK
    length = stop - begin
    master, dialogue, duck = (np.zeros((length, 2), np.float32) for _ in range(3))
    solo = any(t["solo"] for t in doc["tracks"])
    tracks = {t["id"]: t for t in doc["tracks"]}
    for c in doc["clips"]:
        t = tracks[c["track"]]
        if original and c["id"] != original:
            continue
        if not original and (t["muted"] or (solo and not t["solo"])):
            continue
        if not doc["assets"][c["asset"]]["audio"]:
            continue
        a, b = max(begin, c["start"]), min(stop, end(c))
        if b <= a:
            continue
        if stem and c["track"] != stem and t["role"] != "dialogue":
            continue
        signal = segment(doc, c, a, b, t, bool(original))
        sl = slice(a - begin, a - begin + len(signal))
        if t["role"] == "dialogue":
            dialogue[sl] += signal
        if stem and c["track"] != stem:
            continue
        dest = duck if c["duck"] and not original else master
        dest[sl] += signal
    if np.any(duck):
        # Causal peak follower, 250ms linear release after speech.
        peak = np.max(np.abs(dialogue), axis=1)
        pad = (-len(peak)) % DUCK_BLOCK
        blocks = np.pad(peak, (0, pad)).reshape(-1, DUCK_BLOCK).max(axis=1)
        active = np.clip((blocks - 0.015) / 0.08, 0, 1)
        envelope = active.copy()
        for i in range(1, min(DUCK_HISTORY, len(active))):
            envelope[i:] = np.maximum(
                envelope[i:], active[:-i] * (1 - i / DUCK_HISTORY)
            )
        attenuation = np.repeat(10 ** (-12 * envelope / 20), DUCK_BLOCK)[:length]
        master += duck * attenuation[:, None]
    return np.clip(master[start - begin : start - begin + count], -1, 1)


def write_audio(doc, out, start, count, stem=None, original=None, depth=3):
    with wave.open(str(out) if isinstance(out, Path) else out, "wb") as f:
        f.setparams((2, depth, RATE, 0, "NONE", "not compressed"))
        for offset in range(0, count, BLOCK):
            data = mix(doc, start + offset, min(BLOCK, count - offset), stem, original)
            if depth == 2:
                f.writeframes((data * 32767).round().astype("<i2").tobytes())
            else:
                pcm = (
                    (data * 8388607).round().astype("<i4").view(np.uint8).reshape(-1, 4)
                )
                f.writeframes(pcm[:, :3].tobytes())


def otio_file(doc, out):
    rt = lambda value: otio.opentime.RationalTime(value, RATE)
    tr = lambda start, count: otio.opentime.TimeRange(rt(start), rt(count))
    timeline = otio.schema.Timeline(name=doc["name"])
    timeline.metadata["studioRevision"] = doc["revision"]
    floor = doc.get("minimumDuration", 0)
    if floor and not doc["tracks"]:
        timeline.tracks.source_range = tr(0, floor)
    for t in doc["tracks"]:

        def lane(n):
            track = otio.schema.Track(
                name=t["name"] + (f" ({n})" if n > 1 else ""),
                kind="Audio",
            )
            track.metadata["aiAudioStudio"] = dict(t)
            track.enabled = not t["muted"] and (
                t["solo"] or not any(q["solo"] for q in doc["tracks"])
            )
            timeline.tracks.append(track)
            return track

        lanes = [(lane(1), 0)]
        for c in sorted(
            (q for q in doc["clips"] if q["track"] == t["id"]), key=lambda q: q["start"]
        ):
            i = next(
                (i for i, (_, last) in enumerate(lanes) if last <= c["start"]),
                len(lanes),
            )
            if i == len(lanes):
                lanes.append((lane(i + 1), 0))
            track, last = lanes[i]
            if last < c["start"]:
                track.append(otio.schema.Gap(source_range=tr(0, c["start"] - last)))
            ref = otio.schema.ExternalReference(
                target_url=source(doc, c).as_uri(),
                available_range=tr(0, doc["assets"][c["asset"]]["samples"]),
            )
            clip = otio.schema.Clip(
                name=c["name"],
                media_reference=ref,
                source_range=tr(c["sourceIn"], c["sourceOut"] - c["sourceIn"]),
            )
            clip.metadata["aiAudioStudio"] = dict(c)
            track.append(clip)
            lanes[i] = (track, end(c))
        for track, last in lanes:
            if last < floor:
                track.append(otio.schema.Gap(source_range=tr(0, floor - last)))
    otio.adapters.write_to_file(timeline, str(out))


def export(doc, kind):
    total = duration(doc)
    if not total:
        raise ValueError("请先添加片段")
    if kind not in ("wav", "mp3", "stems", "otio", "licenses"):
        raise ValueError("导出格式无效")
    folder = ROOT / "exports" / (f"r{doc['revision']}-" + uid()[:8])
    folder.mkdir()
    if kind == "licenses":
        import csv

        out = folder / "素材版权清单.csv"
        with out.open("w", newline="", encoding="utf-8-sig") as f:
            writer = csv.writer(f)
            writer.writerow(
                [
                    "素材",
                    "作者",
                    "来源",
                    "许可证",
                    "原始页面",
                    "许可链接",
                    "采用版本",
                    "工程内路径",
                ]
            )
            for key in dict.fromkeys(c["asset"] for c in doc["clips"]):
                a = doc["assets"][key]
                at = a["attribution"]
                writer.writerow(
                    [
                        a["name"],
                        at["creator"],
                        at["provider"],
                        at["license"],
                        at["source"],
                        at["licenseUrl"],
                        at["variant"],
                        a["path"],
                    ]
                )
        return out
    if kind == "otio":
        out = folder / "timeline.otio"
        otio_file(doc, out)
        return out
    if kind == "stems":
        out = folder / "分轨.zip"
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
            for i, t in enumerate(doc["tracks"], 1):
                label = (
                    re.sub(r"[^\w\- .一-鿿]", "_", t["name"])[:70].strip(" .") or "音轨"
                )
                f = folder / (f"{i:02d}_" + label + ".wav")
                write_audio(doc, f, 0, total, t["id"])
                z.write(f, f.name)
                f.unlink()
        return out
    wav = folder / "混音.wav"
    write_audio(doc, wav, 0, total)
    if kind == "wav":
        return wav
    out = folder / ("成片." + kind)
    run(FF + ["-i", wav, "-codec:a", "libmp3lame", "-b:a", "256k", out])
    wav.unlink()
    return out
