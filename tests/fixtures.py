"""Create synthetic sync inputs and read timings (never copy or write the supplied recording)."""

import argparse
import csv
import json
import math
import os
import subprocess
import tempfile
from pathlib import Path

def seconds(s):
    h, m, sec = s.split(":")
    return int(h) * 3600 + int(m) * 60 + float(sec)


def read_media():
    location = os.environ.get("STUDIO_QA_MEDIA")
    if not location:
        raise SystemExit("Set STUDIO_QA_MEDIA to your fixture.json, its directory, or a legacy cue CSV.")
    manifest = Path(location).expanduser().resolve()
    if manifest.is_dir():
        manifest = manifest / "fixture.json"
    if manifest.suffix.lower() == ".csv":
        with manifest.open(encoding="utf-8-sig", newline="") as f:
            cue = next((row for row in csv.DictReader(f) if row["轨道或标记"] == "对白"), None)
        if not cue:
            raise ValueError("The cue CSV must contain a 对白 row")
        root = manifest.parent.parent
        layers = list((manifest.parent / "分轨").glob("02*.flac"))
        if len(layers) != 1:
            raise ValueError("The cue CSV needs one sibling 分轨/02*.flac ambience file")
        media = dict(raw=cue["素材或原录音"], env=str(layers[0]), start=seconds(cue["成片入点"]),
                     sourceIn=seconds(cue["素材入点"]), sourceOut=seconds(cue["素材出点"]))
    else:
        root = manifest.parent
        media = json.loads(manifest.read_text(encoding="utf-8-sig"))
    voice = (root / media["raw"]).resolve(strict=True)
    environment = (root / media["env"]).resolve(strict=True)
    start, source_in, source_out = (float(media[k]) for k in ("start", "sourceIn", "sourceOut"))
    if not (all(map(math.isfinite, (start, source_in, source_out))) and start >= 0 and 0 <= source_in < source_out):
        raise ValueError("Use finite seconds with start >= 0 and 0 <= sourceIn < sourceOut")
    if not (voice.is_file() and environment.is_file() and voice != environment):
        raise ValueError("The fixture must reference two different local media files")
    return dict(root=str(voice.parent), raw=voice.name, env=str(environment), start=start,
                sourceIn=source_in, sourceOut=source_out)


parser = argparse.ArgumentParser()
parser.add_argument("--media-only", action="store_true", help="Read external media references without generating test signals.")
options = parser.parse_args()
media = read_media()
if options.media_only:
    print(json.dumps(media, ensure_ascii=True))
    raise SystemExit(0)
scratch = Path(tempfile.mkdtemp(prefix="studio-qa-"))
video = scratch / "同步标记测试片.mp4"
mp3 = scratch / "脉冲测试.mp3"
subprocess.run(
    [
        "ffmpeg",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=320x180:r=30:d=6",
        "-f",
        "lavfi",
        "-i",
        "aevalsrc=if(between(mod(t\\,2)\\,1\\,1.10)\\,0.6*sin(2*PI*880*t)\\,0):s=48000:d=6",
        "-vf",
        "drawbox=x=0:y=0:w=iw:h=ih:t=fill:color=white:enable='between(mod(t,2),1,1.09)'",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        str(video),
    ],
    check=True,
)
subprocess.run(
    [
        "ffmpeg",
        "-loglevel",
        "error",
        "-i",
        str(video),
        "-vn",
        "-c:a",
        "libmp3lame",
        str(mp3),
    ],
    check=True,
)
print(
    json.dumps(
        dict(
            **media,
            video=str(video),
            mp3=str(mp3),
            scratch=str(scratch),
        ),
        ensure_ascii=True,
    )
)
