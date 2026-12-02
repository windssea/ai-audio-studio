import hashlib
import json
import math
import struct
import subprocess
import threading
from functools import lru_cache
from pathlib import Path

import numpy as np

from .store import RATE, ROOT, asset, put_asset, relative

EXT = {
    ".mp4",
    ".mkv",
    ".mov",
    ".webm",
    ".avi",
    ".m4v",
    ".wav",
    ".mp3",
    ".flac",
    ".ogg",
    ".m4a",
    ".aac",
    ".aif",
    ".aiff",
    ".opus",
}
FF = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y"]
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def run(args, timeout=None):
    p = subprocess.run(
        [str(x) for x in args],
        capture_output=True,
        creationflags=FLAGS,
        timeout=timeout,
    )
    if p.returncode:
        raise ValueError(p.stderr.decode("utf-8", "replace")[-1300:] or "媒体处理失败")
    return p.stdout


def register(path, attribution=None, name=None, preserve_silent=False):
    p = Path(path).expanduser().resolve()
    if p.suffix.lower() not in EXT or not p.is_file():
        raise ValueError("请选择存在的音频或含音轨的媒体文件")
    data = json.loads(
        run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_streams",
                "-show_format",
                "-of",
                "json",
                p,
            ]
        )
    )
    streams = data["streams"]
    audio = next((s for s in streams if s["codec_type"] == "audio"), None)
    video = next(
        (
            s
            for s in streams
            if s["codec_type"] == "video"
            and not s.get("disposition", {}).get("attached_pic")
        ),
        None,
    )
    if not audio and not video:
        raise ValueError("没有可用的音频流")
    if not audio and not preserve_silent:
        raise ValueError("容器内没有可导入的音流")
    length = float(data["format"]["duration"])
    if not math.isfinite(length) or length <= 0:
        raise ValueError("无法确定素材时长")
    stat = p.stat()
    ident = hashlib.sha256(
        f"{p}/{stat.st_size}/{stat.st_mtime_ns}".encode()
    ).hexdigest()[:24]
    default = dict(
        provider="本地",
        creator="",
        license="用户提供，权利待确认",
        source="",
        licenseUrl="",
        variant="本地原件",
    )
    try:
        old = asset(ident)
        default.update(old["attribution"])
        name = name or old["name"]
    except ValueError:
        pass
    return put_asset(
        dict(
            id=ident,
            name=name or p.name,
            path=relative(p, ROOT),
            samples=round(length * RATE),
            size=stat.st_size,
            audio=bool(audio),
            video=bool(video),
            videoCodec=video["codec_name"] if video else "",
            format=p.suffix[1:].upper(),
            attribution={**default, **(attribution or {})},
        )
    )


@lru_cache(maxsize=512)
def cache_lock(key):
    return threading.Lock()


def audition_file(a):
    path = ROOT / a["path"]
    if not a["audio"]:
        raise ValueError("历史素材没有音流，时间轴保留原时码")
    if not a.get("video") and path.suffix.lower() in (
        ".wav",
        ".mp3",
        ".flac",
        ".m4a",
        ".ogg",
        ".opus",
    ):
        return path
    dest = ROOT / "cache" / (a["id"] + "-audio.flac")
    with cache_lock(str(dest)):
        if not dest.exists():
            tmp = dest.with_suffix(".partial.flac")
            run(FF + ["-i", path, "-map", "0:a:0", "-vn", "-c:a", "flac", tmp])
            tmp.replace(dest)
    return dest


def peaks(a):
    """BBC audiowaveform v2 binary, 8-bit mono min/max per 256 timeline samples."""
    dest = ROOT / "cache" / (a["id"] + "-display.dat")
    with cache_lock(str(dest)):
        if dest.exists():
            return dest
        tmp = dest.with_suffix(".partial")
        step = 256
        with tmp.open("wb") as f:
            f.write(bytes(24))
            count = 0
            amplitude = 1
            if a["audio"]:
                args = FF + [
                    "-i",
                    str(ROOT / a["path"]),
                    "-map",
                    "0:a:0",
                    "-ar",
                    str(RATE),
                    "-ac",
                    "1",
                    "-f",
                    "s16le",
                    "pipe:1",
                ]
                with subprocess.Popen(
                    args,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    creationflags=FLAGS,
                ) as proc:
                    while raw := proc.stdout.read(step * 2 * 4096):
                        samples = np.frombuffer(raw, dtype="<i2")
                        remainder = len(samples) % step
                        if remainder:
                            samples = np.pad(samples, (0, step - remainder))
                        windows = samples.reshape(-1, step)
                        values = np.column_stack(
                            (windows.min(axis=1), windows.max(axis=1))
                        )
                        amplitude = max(
                            amplitude, int(np.max(np.abs(values.astype(np.int32))))
                        )
                        f.write(values.astype("<i2").tobytes())
                        count += len(windows)
                    err = proc.stderr.read()
                    if proc.wait():
                        raise ValueError(err.decode(errors="replace")[-800:])
            else:
                count = math.ceil(a["samples"] / step)
                f.write(bytes(4 * count))
        # Scale only the displayed peaks. Keep low-level ambience legible without
        # changing PCM, gain, or comparative dynamics within a source.
        with tmp.open("rb+") as f:
            consumed = written = 24
            while consumed < 24 + 4 * count:
                f.seek(consumed)
                raw = f.read(4 * 65536)
                values = np.frombuffer(raw, dtype="<i2")
                consumed += len(raw)
                f.seek(written)
                compact = (
                    np.rint(values.astype(np.float32) * (126 / amplitude))
                    .astype("i1")
                    .tobytes()
                )
                f.write(compact)
                written += len(compact)
            f.truncate(written)
            f.seek(0)
            f.write(struct.pack("<iiiiii", 2, 1, RATE, step, count, 1))
        tmp.replace(dest)
    return dest
