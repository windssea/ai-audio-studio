"""Local asset index and atomic, revisioned non-destructive project documents."""

import copy
import json
import math
import os
import re
import sqlite3
import threading
import uuid
from pathlib import Path

from fastapi import HTTPException

RATE = 48000
ROOT = Path(
    os.environ.get("STUDIO_HOME")
    or Path(os.environ.get("LOCALAPPDATA", Path.home())) / "AI Audio Studio"
).resolve()
for folder in ("projects", "assets", "cache", "exports", "models"):
    (ROOT / folder).mkdir(parents=True, exist_ok=True)
LOCK = threading.RLock()
TRACKS = [
    ("dialogue", "对白", "#64bcdb"),
    ("ambience", "环境音", "#77c4a1"),
    ("foley", "拟音", "#e2b879"),
    ("sfx", "特效", "#ce94c6"),
    ("bgm", "BGM", "#9a9ee7"),
]


def uid():
    return uuid.uuid4().hex


def dumps(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def db():
    conn = sqlite3.connect(ROOT / "library.sqlite", timeout=15)
    conn.execute(
        "create table if not exists assets(id text primary key, data text not null)"
    )
    return conn


def assets():
    with db() as conn:
        return [
            json.loads(row[0])
            for row in conn.execute("select data from assets order by rowid desc")
        ]


def put_asset(item):
    with db() as conn:
        conn.execute(
            "insert or replace into assets values(?,?)", (item["id"], dumps(item))
        )
    return item


def asset(key):
    with db() as conn:
        row = conn.execute("select data from assets where id=?", (key,)).fetchone()
    if not row:
        raise ValueError("素材未登记")
    return json.loads(row[0])


def relative(path, base):
    try:
        return Path(os.path.relpath(path, base)).as_posix()
    except ValueError:  # Windows cross-volume references
        return Path(path).as_posix()


def docpath(pid):
    if (
        not isinstance(pid, str)
        or len(pid) != 32
        or any(c not in "0123456789abcdef" for c in pid)
    ):
        raise ValueError("工程编号无效")
    return ROOT / "projects" / pid / "timeline.json"


def write(doc):
    path = docpath(doc["id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        f.write(dumps(doc))
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(path)


def new(name):
    name = str(name).strip()
    if not 1 <= len(name) <= 100:
        raise ValueError("工程名须为 1–100 字")
    doc = dict(
        schema=2,
        id=uid(),
        name=name,
        sampleRate=RATE,
        minimumDuration=0,
        revision=0,
        tracks=[
            dict(id=k, role=k, name=n, color=c, muted=False, solo=False, gain=0, pan=0)
            for k, n, c in TRACKS
        ],
        clips=[],
        assets={},
        _undo=[],
        _redo=[],
        lastEdit="新建工程",
    )
    with LOCK:
        write(doc)
    return public(doc)


ROLES = {k: (n, color) for k, n, color in TRACKS}
ROLES["audio"] = ("音频", "#9ba3ec")


def upgrade(doc):
    if doc.get("schema") == 2:
        return doc
    if doc.get("schema") != 1:
        raise ValueError("不支持的工程格式")
    for state in [doc, *doc.get("_undo", []), *doc.get("_redo", [])]:
        for track in state["tracks"]:
            track["role"] = track["id"] if track["id"] in ROLES else "audio"
            if track["id"] == "video" and track["name"] == "视频":
                track["name"] = "容器原声"
    doc["schema"] = 2
    return doc


def read(pid):
    path = docpath(pid)
    with LOCK:
        if not path.exists():
            raise HTTPException(404, "工程不存在")
        return upgrade(json.loads(path.read_text("utf-8")))


def public(doc):
    return {
        **{k: v for k, v in doc.items() if not k.startswith("_")},
        "canUndo": bool(doc.get("_undo")),
        "canRedo": bool(doc.get("_redo")),
    }


def snap(doc):
    return {
        **{k: doc[k] for k in ("name", "tracks", "clips", "assets")},
        "minimumDuration": doc.get("minimumDuration", 0),
    }


def bounded(value, lo, hi):
    if (
        isinstance(value, bool)
        or not isinstance(value, (float, int))
        or not math.isfinite(value)
        or not lo <= value <= hi
    ):
        raise ValueError(f"数值超出范围 {lo:g} … {hi:g}")
    return value


def sample(value):
    bounded(value, 0, RATE * 86400 * 30)
    if int(value) != value:
        raise ValueError("时间必须使用整数采样")
    return int(value)


def item(rows, ident):
    for row in rows:
        if row["id"] == ident:
            return row
    raise ValueError("轨道或片段已不存在")


def project_asset(doc, asset_id):
    if not isinstance(asset_id, str):
        raise ValueError("素材 ID 无效")
    a = asset(asset_id)
    a["path"] = relative(ROOT / a["path"], docpath(doc["id"]).parent)
    return a


def split_clip(c, at):
    if not c["start"] < at < end(c):
        raise ValueError("请将播放头置于片段内部")
    cut = c["sourceIn"] + at - c["start"]
    # Fades and normalization keep their original source reference on both sides.
    env = c.get("envelope") or [
        c["sourceIn"], c["sourceOut"], c["fadeIn"], c["fadeOut"]
    ]
    right = {**c, "id": uid(), "start": at, "sourceIn": cut, "envelope": list(env)}
    if "asmr" in c and c["asmr"] is not None:
        right["asmr"] = copy.deepcopy(c["asmr"])
    if "asmrTags" in c and c["asmrTags"] is not None:
        right["asmrTags"] = copy.deepcopy(c["asmrTags"])
    c.update(sourceOut=cut, envelope=list(env))
    return right


def insert_gap(doc, at, length, track=None):
    if length == 0:
        raise ValueError("空白时长须至少为一个采样")
    target_track = None
    if track is not None:
        if not isinstance(track, str) or not track.strip():
            raise ValueError("音轨 ID 无效")
        target_track = item(doc["tracks"], track)["id"]
    resume = sample(at + length)
    # Only a deliberately extended ending needs storage. Other ends follow clips.
    floor = doc.get("minimumDuration", 0)
    if at >= duration(doc):
        doc["minimumDuration"] = resume
    elif target_track is None and floor and at <= floor:
        doc["minimumDuration"] = sample(floor + length)

    clips = []
    for c in doc["clips"]:
        clips.append(c)
        if target_track is not None and c["track"] != target_track:
            continue
        if c["start"] >= at:
            c["start"] = sample(c["start"] + length)
        elif end(c) > at:
            right = split_clip(c, at)
            right["start"] = resume
            clips.append(right)
    doc["clips"] = clips


def effective_fades(c):
    clip_dur = max(0, c["sourceOut"] - c["sourceIn"])
    env = c.get("envelope")
    if not env:
        return min(clip_dur, max(0, c["fadeIn"])), min(clip_dur, max(0, c["fadeOut"]))
    first, last, fi, fo = env
    fade_in_end = first + max(0, fi)
    fade_out_start = last - max(0, fo)
    eff_in = (
        max(0, min(c["sourceOut"], fade_in_end) - c["sourceIn"])
        if fi > 0 and c["sourceIn"] < fade_in_end
        else 0
    )
    eff_out = (
        max(0, c["sourceOut"] - max(c["sourceIn"], fade_out_start))
        if fo > 0 and c["sourceOut"] > fade_out_start
        else 0
    )
    return min(clip_dur, int(eff_in)), min(clip_dur, int(eff_out))


def clamp_fades(fi, fo, dur):
    dur = max(0, int(dur))
    fi = max(0, int(fi))
    fo = max(0, int(fo))
    if fi + fo <= dur:
        return fi, fo
    if dur <= 0:
        return 0, 0
    total = fi + fo
    next_in = (fi * dur) // total
    next_out = min(fo, dur - next_in)
    return next_in, next_out


def merge_intervals(spans):
    merged = []
    for a, b in sorted(spans):
        if b <= a:
            continue
        if merged and a <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((a, b))
    return merged


def shift_for_intervals(pos, intervals):
    shift = 0
    for a, b in intervals:
        if pos >= b:
            shift += b - a
        elif pos > a:
            shift += pos - a
    return shift


def ripple_delete(doc, ids, track=None, scope=None):
    if (
        not isinstance(ids, list)
        or not ids
        or not all(isinstance(i, str) for i in ids)
        or len(set(ids)) != len(ids)
    ):
        raise ValueError("波纹删除需要不同的片段 ID 列表")
    if scope is not None and scope not in ("all", "track"):
        raise ValueError("波纹删除作用范围须为 all 或 track")
    target_track = None
    if track is not None:
        if not isinstance(track, str) or not track.strip():
            raise ValueError("音轨 ID 无效")
        target_track = item(doc["tracks"], track)["id"]
    removed = [item(doc["clips"], ident) for ident in ids]
    removed_set = set(ids)
    remaining = [c for c in doc["clips"] if c["id"] not in removed_set]

    if target_track is not None:
        track_removed = [c for c in removed if c["track"] == target_track] or removed
        intervals = merge_intervals((c["start"], end(c)) for c in track_removed)
        for c in remaining:
            if c["track"] == target_track:
                c["start"] = sample(
                    c["start"] - shift_for_intervals(c["start"], intervals)
                )
    elif scope == "track":
        by_track = {}
        for c in removed:
            by_track.setdefault(c["track"], []).append((c["start"], end(c)))
        merged_by_track = {
            tid: merge_intervals(spans) for tid, spans in by_track.items()
        }
        for c in remaining:
            intervals = merged_by_track.get(c["track"])
            if intervals:
                c["start"] = sample(
                    c["start"] - shift_for_intervals(c["start"], intervals)
                )
    else:
        intervals = merge_intervals((c["start"], end(c)) for c in removed)
        for c in remaining:
            c["start"] = sample(
                c["start"] - shift_for_intervals(c["start"], intervals)
            )
        floor = doc.get("minimumDuration", 0)
        if floor:
            doc["minimumDuration"] = max(
                0, floor - shift_for_intervals(floor, intervals)
            )

    doc["clips"] = remaining


def close_gap(doc, at, track=None):
    target_track = None
    if track is not None:
        if not isinstance(track, str) or not track.strip():
            raise ValueError("音轨 ID 无效")
        target_track = item(doc["tracks"], track)["id"]
    scoped = [
        c
        for c in doc["clips"]
        if target_track is None or c["track"] == target_track
    ]
    if any(c["start"] <= at < end(c) for c in scoped):
        raise ValueError("此处位于片段内部，没有可合拢的空白")
    prev_end = max((end(c) for c in scoped if end(c) <= at), default=0)
    next_starts = [c["start"] for c in scoped if c["start"] > at]
    if not next_starts:
        raise ValueError("此处之后没有后续片段，无需合拢空白")
    next_start = min(next_starts)
    gap = next_start - prev_end
    if gap <= 0:
        raise ValueError("此处没有可合拢的空白")
    for c in scoped:
        if c["start"] >= next_start:
            c["start"] = sample(c["start"] - gap)
    if target_track is None:
        floor = doc.get("minimumDuration", 0)
        if floor >= next_start:
            doc["minimumDuration"] = max(0, floor - gap)


def modify(doc, op):
    if not isinstance(op, dict):
        raise ValueError("操作必须是 JSON 对象")
    kind = op.get("type")
    if kind == "insert-gap":
        if op.keys() - {"type", "at", "duration", "track"}:
            raise ValueError("插入空白包含未知参数")
        insert_gap(doc, sample(op["at"]), sample(op["duration"]), op.get("track"))
        return
    if kind == "ripple-delete":
        if op.keys() - {"type", "ids", "track", "scope"}:
            raise ValueError("波纹删除包含未知参数")
        ripple_delete(doc, op.get("ids"), op.get("track"), op.get("scope"))
        return
    if kind == "close-gap":
        if op.keys() - {"type", "at", "track"}:
            raise ValueError("合拢空白包含未知参数")
        close_gap(doc, sample(op["at"]), op.get("track"))
        return
    if kind == "clips.move":
        ids = op.get("ids")
        delta = op.get("delta")
        if (
            not isinstance(ids, list)
            or not ids
            or not all(isinstance(i, str) for i in ids)
            or len(set(ids)) != len(ids)
            or type(delta) is not int
        ):
            raise ValueError("整组移动需要不同的片段 ID 和整数采样差")
        group = [item(doc["clips"], ident) for ident in ids]
        for c in group:
            sample(c["start"] + delta)
        for c in group:
            c["start"] += delta
        return
    if kind == "track.add":
        role = op.get("role", "audio")
        if role not in ROLES:
            raise ValueError("音轨用途无效")
        default, color = ROLES[role]
        name = op.get("name", default)
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 100:
            raise ValueError("音轨名须为 1–100 字")
        ident = op.get("id") or uid()
        if (
            not isinstance(ident, str)
            or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", ident)
            or any(t["id"] == ident for t in doc["tracks"])
        ):
            raise ValueError("音轨 ID 无效或已存在")
        doc["tracks"].append(
            dict(
                id=ident,
                name=name.strip(),
                role=role,
                color=color,
                muted=False,
                solo=False,
                gain=0,
                pan=0,
            )
        )
        return
    if kind in ("track.delete", "track.move"):
        t = item(doc["tracks"], op["id"])
        if kind == "track.delete":
            doc["clips"] = [c for c in doc["clips"] if c["track"] != t["id"]]
            doc["tracks"].remove(t)
        else:
            index = op["index"]
            if type(index) is not int or not 0 <= index < len(doc["tracks"]):
                raise ValueError("轨道排序位置无效")
            doc["tracks"].remove(t)
            doc["tracks"].insert(index, t)
        return
    if kind == "rename":
        name = str(op.get("name", "")).strip()[:100]
        if not name:
            raise ValueError("请输入工程名")
        doc["name"] = name
        return
    if kind == "add":
        track = item(doc["tracks"], op["track"])
        a = project_asset(doc, op["asset"])
        doc["assets"][a["id"]] = a
        c = dict(
            id=uid(),
            asset=a["id"],
            track=track["id"],
            name=a["name"],
            start=sample(op.get("start", 0)),
            sourceIn=0,
            sourceOut=a["samples"],
            gain=0,
            pan=0,
            fadeIn=0,
            fadeOut=0,
            denoise=False,
            normalize=False,
            duck=False,
        )
        adjustable = {
            "sourceIn",
            "sourceOut",
            "name",
            "gain",
            "pan",
            "fadeIn",
            "fadeOut",
            "denoise",
            "normalize",
            "duck",
            "asmr",
            "asmrTags",
        }
        if op.keys() - adjustable - {"type", "asset", "track", "start"}:
            raise ValueError("添加片段包含未知参数")
        for k in adjustable:
            if k in op and op[k] is not None:
                c[k] = op[k]
        doc["clips"].append(c)
        validate_clip(doc, c)
        return
    if kind == "clip.replace-source":
        if op.keys() != {"type", "id", "asset"}:
            raise ValueError("换源需要片段 ID 与新素材 ID")
        c = item(doc["clips"], op["id"])
        original = doc["assets"][c["asset"]]
        a = project_asset(doc, op["asset"])
        if not a["audio"] or a["samples"] != original["samples"]:
            raise ValueError("换源须使用与完整原素材在 48 kHz 网格等长的音频")
        doc["assets"].setdefault(a["id"], a)
        c["asset"] = a["id"]
        validate_clip(doc, c)
        return
    if kind == "track":
        t = item(doc["tracks"], op["id"])
        keys = {"gain", "pan", "muted", "solo", "name"}
        target = t
    elif kind in ("clip", "delete", "split"):
        c = item(doc["clips"], op["id"])
        if kind == "delete":
            doc["clips"].remove(c)
            return
        if kind == "split":
            doc["clips"].append(split_clip(c, sample(op["at"])))
            return
        keys = {
            "gain",
            "pan",
            "name",
            "start",
            "sourceIn",
            "sourceOut",
            "fadeIn",
            "fadeOut",
            "track",
            "denoise",
            "duck",
            "normalize",
            "asmr",
            "asmrTags",
        }
        target = c
    else:
        raise ValueError("未知编辑操作")
    changes = op.get("set")
    if not isinstance(changes, dict) or not changes or changes.keys() - keys:
        raise ValueError("不支持的属性")
    for k, v in changes.items():
        if (
            k in ("denoise", "duck", "normalize", "muted", "solo")
            and type(v) is not bool
        ):
            raise ValueError("开关值无效")
        if k == "gain":
            bounded(v, -96, 24)
        if k == "pan":
            bounded(v, -1, 1)
        if k == "name" and (not isinstance(v, str) or not v.strip() or len(v) > 200):
            raise ValueError("片段名称无效")
    target.update(changes)
    if kind == "clip":
        if "asmr" in changes and changes["asmr"] is None:
            target.pop("asmr", None)
        if "asmrTags" in changes and changes["asmrTags"] is None:
            target.pop("asmrTags", None)
        trimming = bool(changes.keys() & {"sourceIn", "sourceOut"})
        editing_fades = bool(changes.keys() & {"fadeIn", "fadeOut"})
        if trimming or editing_fades:
            if target.get("envelope") and not editing_fades:
                eff_in, eff_out = effective_fades(target)
                target["fadeIn"], target["fadeOut"] = eff_in, eff_out
            target.pop("envelope", None)
            if trimming and not editing_fades:
                new_dur = target["sourceOut"] - target["sourceIn"]
                if new_dur > 0:
                    target["fadeIn"], target["fadeOut"] = clamp_fades(
                        target["fadeIn"], target["fadeOut"], new_dur
                    )
        validate_clip(doc, target)


def validate_clip(doc, c):
    a = doc["assets"][c["asset"]]
    bounded(c["gain"], -96, 24)
    bounded(c["pan"], -1, 1)
    for k in ("duck", "denoise", "normalize"):
        if type(c[k]) is not bool:
            raise ValueError("音频处理开关值无效")
    for k in ("start", "sourceIn", "sourceOut", "fadeIn", "fadeOut"):
        sample(c[k])
    if not 0 <= c["sourceIn"] < c["sourceOut"] <= a["samples"]:
        raise ValueError("源入点或源出点超出素材")
    if not isinstance(c["name"], str) or len(c["name"]) > 200:
        raise ValueError("片段名过长")
    if (
        not c.get("envelope")
        and c["fadeIn"] + c["fadeOut"] > c["sourceOut"] - c["sourceIn"]
    ):
        raise ValueError("淡入与淡出总时长不能超过片段长度")
    track = item(doc["tracks"], c["track"])
    if c["duck"] and track["role"] != "bgm":
        raise ValueError("自动闪避适用于 BGM 轨")
    if "asmr" in c:
        from .asmr import validate_asmr_config

        validated = validate_asmr_config(c["asmr"])
        if validated is None:
            c.pop("asmr", None)
        else:
            c["asmr"] = validated
    if "asmrTags" in c:
        from .asmr import validate_asmr_tags

        validated_tags = validate_asmr_tags(c["asmrTags"])
        if validated_tags is None:
            c.pop("asmrTags", None)
        else:
            c["asmrTags"] = validated_tags


def end(c):
    return c["start"] + c["sourceOut"] - c["sourceIn"]


def duration(doc):
    last_clip = max((end(c) for c in doc["clips"]), default=0)
    return max(doc.get("minimumDuration", 0), last_clip)


def check(doc, revision):
    if type(revision) is not int or doc["revision"] != revision:
        raise HTTPException(
            409,
            f"版本冲突，当前为 r{doc['revision']}。已保留最新修改，请检查后重新操作。",
            headers={"X-Studio-Revision": str(doc["revision"])},
        )


def commit(pid, revision, ops, actor):
    with LOCK:
        doc = read(pid)
        check(doc, revision)
        if not isinstance(ops, list) or not 1 <= len(ops) <= 1000:
            raise ValueError("编辑操作为空或过多")
        before = copy.deepcopy(snap(doc))
        if len(ops) == 1 and ops[0].get("type") in ("undo", "redo"):
            undo = ops[0]["type"] == "undo"
            source, dest = ("_undo", "_redo") if undo else ("_redo", "_undo")
            if not doc[source]:
                raise ValueError("没有可恢复的编辑")
            doc[dest].append(before)
            doc.update({"minimumDuration": 0, **doc[source].pop()})
        else:
            for op in ops:
                modify(doc, op)
            doc["_undo"] = (doc["_undo"] + [before])[-40:]
            doc["_redo"] = []
        doc["revision"] += 1
        doc["lastEdit"] = actor
        write(doc)
        return public(doc)
