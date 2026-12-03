"""AI Audio Studio public CLI. JSON output, integer revisions, no third-party Python imports."""

import argparse
import hashlib
import json
import math
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

RATE = 48000


class ApiError(Exception):
    def __init__(self, payload):
        self.payload = payload
        super().__init__(payload.get("message", "request failed"))


def call(url, body=None):
    payload = (
        None if body is None else json.dumps(body, allow_nan=False).encode("ascii")
    )
    req = (
        Request(url, payload, {"Content-Type": "application/json"})
        if payload is not None
        else Request(url)
    )
    try:
        with urlopen(req, timeout=600) as response:
            return json.load(response)
    except HTTPError as exc:
        try:
            detail = json.load(exc).get("detail")
        except ValueError:
            detail = exc.reason
        result = {"ok": False, "status": exc.code, "message": detail}
        if exc.headers.get("X-Studio-Revision"):
            result["currentRevision"] = int(exc.headers["X-Studio-Revision"])
        raise ApiError(result) from exc


def input_json(file):
    if file == "-":
        return json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
    return json.loads(Path(file).read_text("utf-8-sig"))


def free_audio_credit(media):
    manifest = media.parent / ".free-audio-manifest.json"
    entries = input_json(manifest)
    if not isinstance(entries, list):
        raise ValueError(f"Expected a list of downloaded sounds in {manifest}")
    matches = [
        entry for entry in entries
        if isinstance(entry, dict) and entry.get("file") == media.name
    ]
    if len(matches) != 1:
        raise ValueError(f"Expected one credit entry for {media.name} in {manifest}")
    sound = matches[0]
    if not sound.get("license") or not sound.get("landingUrl"):
        raise ValueError("The free-audio entry needs a license and a source page")
    credit = {
        "provider": sound.get("provider") or "Openverse / free-audio",
        "creator": sound.get("creator") or "",
        "license": f"{sound['license']} {sound.get('licenseVersion') or ''}".strip(),
        "source": sound["landingUrl"],
        "licenseUrl": sound.get("licenseUrl") or "",
        "variant": sound.get("variant") or "free-audio 下载文件（清单未标注版本）",
        "credit": sound.get("attribution") or "",
    }
    if sound.get("mediaUrl"):
        credit["mediaUrl"] = sound["mediaUrl"]
    return credit


def derived_credit(base, media, asset_id):
    original = next((a for a in call(base + "/assets") if a["id"] == asset_id), None)
    if original is None:
        raise ValueError("Original asset ID does not exist")
    src = Path(call(base + "/settings")["home"]) / original["path"]
    if src.resolve() == media:
        raise ValueError("A derived asset must have its own file")
    credit = original["attribution"]
    return {
        **credit,
        "derivedFrom": asset_id,
        "variant": "处理分轨 · " + (credit.get("variant") or "原素材"),
    }


def timeline_span(row, clip):
    """Map one complete source-seconds range to the audible part of this clip."""
    start, end = row.get("start"), row.get("end")
    if not all(type(t) in (float, int) and 0 <= t <= sys.maxsize / RATE for t in (start, end)):
        raise ValueError("WhisperX timestamps must be finite nonnegative source seconds")
    if end < start:
        raise ValueError("WhisperX end precedes start")
    a, b = round(start * RATE), round(end * RATE)
    source_in, source_out = int(clip["sourceIn"]), int(clip["sourceOut"])
    left, right = max(a, source_in), min(b, source_out)
    # A zero-duration aligned token is a point inside the half-open clip.
    if right <= left and not (a == b and source_in <= a < source_out):
        return None
    offset = int(clip["start"]) - source_in
    return {
        "sourceStart": start, "sourceEnd": end,
        "startSample": left + offset, "endSample": right + offset,
        "start": (left + offset) / RATE, "end": (right + offset) / RATE,
        "clipped": a != left or b != right,
    }


def map_transcript(doc, clip_id, transcript):
    if not isinstance(transcript, dict) or not isinstance(transcript.get("segments"), list):
        raise ValueError("Expected WhisperX JSON with a segments array")
    if transcript.get("timeBase", "source_seconds") != "source_seconds":
        raise ValueError("Input must use seconds from the start of the complete source file")
    c = next((c for c in doc["clips"] if c["id"] == clip_id), None)
    if c is None:
        raise ValueError("Clip ID does not exist in this project")
    segments = []
    for segment in transcript["segments"]:
        if not isinstance(segment, dict):
            raise ValueError("Invalid WhisperX segment")
        span = timeline_span(segment, c)
        if span is None:
            continue
        mapped = dict(span, sourceText=segment.get("text", ""), words=[], unplacedWords=[])
        if "speaker" in segment:
            mapped["speaker"] = segment["speaker"]
        words = segment.get("words")
        if words is None:
            words = []
        if not isinstance(words, list):
            raise ValueError("Expected an array of WhisperX words")
        for index, word in enumerate(words):
            if not isinstance(word, dict) or not isinstance(word.get("word"), str):
                raise ValueError("Invalid WhisperX word")
            token = {"word": word["word"], "index": index}
            if "speaker" in word:
                token["speaker"] = word["speaker"]
            if word.get("start") is None or word.get("end") is None:
                mapped["unplacedWords"].append(token)
                continue
            word_span = timeline_span(word, c)
            if word_span is not None:
                mapped["words"].append({**token, **word_span})
        segments.append(mapped)
    return {
        "project": doc["id"], "revision": doc["revision"], "clip": c["id"], "asset": c["asset"],
        "timeBase": "timeline_seconds", "sampleRate": RATE, "language": transcript.get("language"),
        "segments": segments,
    }


def arguments():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--url", default="http://127.0.0.1:17861")
    sub = p.add_subparsers(required=True, dest="command")
    for base in ["projects", "skills", "assets"]:
        sub.add_parser(base)
    register = sub.add_parser("import-asset", help="Register a local audio file by reference")
    register.add_argument("path", type=Path)
    origin = register.add_mutually_exclusive_group()
    origin.add_argument(
        "--free-audio", action="store_true",
        help="Read credits from the adjacent .free-audio-manifest.json",
    )
    origin.add_argument("--derived-from", metavar="ASSET_ID", help="Keep source credit on a processed copy")
    sub.add_parser("new").add_argument("name")
    read = sub.add_parser("read")
    read.add_argument("project")
    mapping = sub.add_parser("map-transcript", help="Map full-source WhisperX times onto an existing clip")
    mapping.add_argument("project")
    mapping.add_argument("clip")
    mapping.add_argument("transcript", type=Path)
    mapping.add_argument("--out", type=Path, help="Write to a new JSON file instead of stdout")
    save = sub.add_parser("save")
    save.add_argument("project")
    save.add_argument("--out", required=True, type=Path)
    restore = sub.add_parser("open")
    restore.add_argument("path", type=Path)
    for name in (
        "edit",
        "move",
        "split",
        "replace-source",
        "insert-gap",
        "gain",
        "track-add",
        "track-rename",
        "track-move",
        "track-delete",
        "undo",
        "redo",
        "render",
        "skill",
    ):
        action = sub.add_parser(name)
        action.add_argument("project")
        action.add_argument("--revision", type=int, required=True)
        if name == "edit":
            action.add_argument(
                "--input",
                required=True,
                help="UTF-8 JSON operation array, or '-' for stdin",
            )
        if name in ("move", "split"):
            action.add_argument("clip")
        if name in ("move", "split", "insert-gap"):
            action.add_argument(
                "--at",
                required=True,
                type=float,
                help="position in seconds on project timeline",
            )
        if name == "replace-source":
            action.add_argument("clip", help="Clip ID to keep")
            action.add_argument("asset", help="Registered, equal-length replacement asset ID")
        if name == "insert-gap":
            action.add_argument(
                "--seconds",
                type=float,
                required=True,
                help="gap length in seconds",
            )
            action.add_argument(
                "--track",
                help="optional track ID to shift only one track (default: all tracks)",
            )
        if name == "gain":
            action.add_argument("track")
            change = action.add_mutually_exclusive_group(required=True)
            change.add_argument("--db", type=float)
            change.add_argument("--delta", type=float)
        if name == "track-add":
            action.add_argument(
                "--role",
                default="audio",
                choices=["dialogue", "ambience", "foley", "sfx", "bgm", "audio"],
            )
            action.add_argument("--name", required=True)
            action.add_argument("--id")
        if name in ("track-rename", "track-move", "track-delete"):
            action.add_argument("track")
        if name == "track-rename":
            action.add_argument("--name", required=True)
        if name == "track-move":
            action.add_argument(
                "--index", type=int, required=True, help="zero-based track index"
            )
        if name == "render":
            action.add_argument(
                "format", choices=["wav", "mp3", "stems", "otio", "licenses"]
            )
            action.add_argument(
                "--wait", action="store_true", help="wait and return output path"
            )
        if name == "skill":
            action.add_argument(
                "name",
                choices=[
                    "audio-director",
                    "audio-editor",
                    "visual-editor",
                    "audio-render",
                    "sound-search",
                ],
            )
            action.add_argument(
                "--input",
                required=True,
                help="UTF-8 JSON containing action, or '-' for stdin",
            )
    job = sub.add_parser("job")
    job.add_argument("id")
    return p.parse_args()


def execute(args):
    base = args.url.rstrip("/") + "/api"
    cmd = args.command
    if cmd == "skills":
        info = call(base + "/skills")
        repo = Path(__file__).resolve().parents[1]
        info["localSkills"] = {
            skill.parent.name: skill.relative_to(repo).as_posix()
            for skill in sorted((repo / ".agents" / "skills").glob("*/SKILL.md"))
            if skill.parent.name not in info["skills"]
        }
        return info
    if cmd in ("projects", "assets"):
        return call(base + "/" + cmd)
    if cmd == "import-asset":
        media = args.path.expanduser().resolve(strict=True)
        body = {"path": str(media)}
        if args.free_audio:
            body["attribution"] = free_audio_credit(media)
        elif args.derived_from:
            body["attribution"] = derived_credit(base, media, args.derived_from)
        return call(base + "/assets/path", body)
    if cmd == "new":
        return call(base + "/projects", {"name": args.name})
    if cmd == "open":
        return call(base + "/open", {"path": str(args.path.resolve())})
    if cmd == "job":
        return call(base + "/jobs/" + args.id)
    url = base + "/projects/" + args.project
    if cmd == "read":
        return call(url)
    if cmd == "map-transcript":
        doc = call(url)
        transcript = input_json(args.transcript)
        result = map_transcript(doc, args.clip, transcript)
        metadata = transcript.get("source")
        digest = metadata.get("sha256") if isinstance(metadata, dict) else None
        result["sourceVerified"] = False
        if digest is not None:
            home = Path(call(base + "/settings")["home"])
            media = home / "projects" / doc["id"] / doc["assets"][result["asset"]]["path"]
            with media.open("rb") as f:
                actual = hashlib.file_digest(f, "sha256").hexdigest()
            if not isinstance(digest, str) or actual != digest.lower():
                raise ValueError("WhisperX source hash differs from the clip's file")
            result["sourceVerified"] = True
        if args.out is None:
            return result
        data = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)
        with args.out.open("x", encoding="utf-8") as f:
            f.write(data)
        return {"ok": True, "file": str(args.out.resolve()), "project": doc["id"],
                "revision": doc["revision"], "sourceVerified": result["sourceVerified"]}
    if cmd == "save":
        snapshot = call(url + "/save")
        with args.out.open("x", encoding="utf8") as f:
            json.dump(snapshot, f, ensure_ascii=False)
        return {
            "ok": True,
            "project": args.project,
            "revision": snapshot["revision"],
            "file": str(args.out.resolve()),
        }
    rev = args.revision
    if cmd == "skill":
        body = input_json(args.input)
        if not isinstance(body, dict):
            raise ValueError("Skill input must be a JSON object")
        return call(url + "/skills/" + args.name, {**body, "revision": rev})
    if cmd == "render":
        ticket = call(
            url + "/skills/audio-render",
            {"revision": rev, "action": "export", "format": args.format},
        )
        if not args.wait:
            return {**ticket, "revision": rev}
        while True:
            state = call(base + "/jobs/" + ticket["job"])
            if state["state"] == "failed":
                raise ApiError(
                    {"ok": False, "status": 400, "message": state["error"], **ticket}
                )
            if state["state"] == "done":
                return {**ticket, **state}
            time.sleep(0.35)
    if cmd == "edit":
        ops = input_json(args.input)
    elif cmd == "replace-source":
        ops = [{"type": "clip.replace-source", "id": args.clip, "asset": args.asset}]
    elif cmd == "insert-gap":
        if not math.isfinite(args.at * RATE) or args.at < 0:
            raise ValueError("Position must be finite and non-negative")
        if not math.isfinite(args.seconds * RATE) or args.seconds <= 0:
            raise ValueError("Gap duration must be finite and positive")
        gap_op = {
            "type": "insert-gap",
            "at": math.floor(args.at * RATE + 0.5),
            "duration": math.floor(args.seconds * RATE + 0.5),
        }
        if args.track is not None:
            gap_op["track"] = args.track
        ops = [gap_op]
    elif cmd == "track-add":
        ops = [
            {"type": "track.add", "name": args.name, "role": args.role, "id": args.id}
        ]
    elif cmd == "track-rename":
        ops = [{"type": "track", "id": args.track, "set": {"name": args.name}}]
    elif cmd == "track-move":
        ops = [{"type": "track.move", "id": args.track, "index": args.index}]
    elif cmd == "track-delete":
        ops = [{"type": "track.delete", "id": args.track}]
    elif cmd in ("undo", "redo"):
        ops = [{"type": cmd}]
    elif cmd in ("move", "split"):
        if not math.isfinite(args.at):
            raise ValueError("Position must be finite")
        sample = round(args.at * RATE)
        ops = (
            [{"type": "clip", "id": args.clip, "set": {"start": sample}}]
            if cmd == "move"
            else [{"type": "split", "id": args.clip, "at": sample}]
        )
    elif cmd == "gain":
        value = args.db
        if args.delta is not None:
            current = call(url)
            # Retain the caller's revision. The server rejects intervening edits.
            track = next((t for t in current["tracks"] if t["id"] == args.track), None)
            if track is None:
                raise ValueError("Track ID does not exist")
            value = track["gain"] + args.delta
        ops = [{"type": "track", "id": args.track, "set": {"gain": value}}]
    else:
        raise ValueError("Unsupported command")
    updated = call(
        url + "/skills/audio-editor", {"revision": rev, "action": "edit", "ops": ops}
    )
    return {
        "ok": True,
        "project": updated["id"],
        "revision": updated["revision"],
        "ops": ops,
        "document": updated,
    }


if __name__ == "__main__":
    try:
        print(json.dumps(execute(arguments()), ensure_ascii=True, allow_nan=False))
    except ApiError as exc:
        print(json.dumps(exc.payload, ensure_ascii=True))
        sys.exit(3 if exc.payload["status"] == 409 else 1)
    except (OSError, ValueError, URLError) as exc:
        print(json.dumps({"ok": False, "message": str(exc)}, ensure_ascii=True))
        sys.exit(1)
