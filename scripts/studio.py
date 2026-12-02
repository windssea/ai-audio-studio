"""AI Audio Studio public CLI. JSON output, integer revisions, no third-party Python imports."""

import argparse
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


def arguments():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--url", default="http://127.0.0.1:17861")
    sub = p.add_subparsers(required=True, dest="command")
    for base in ["projects", "skills", "assets"]:
        sub.add_parser(base)
    register = sub.add_parser("import-asset", help="Register a local audio file by reference")
    register.add_argument("path", type=Path)
    register.add_argument(
        "--free-audio", action="store_true",
        help="Read credits from the adjacent .free-audio-manifest.json",
    )
    sub.add_parser("new").add_argument("name")
    read = sub.add_parser("read")
    read.add_argument("project")
    save = sub.add_parser("save")
    save.add_argument("project")
    save.add_argument("--out", required=True, type=Path)
    restore = sub.add_parser("open")
    restore.add_argument("path", type=Path)
    for name in (
        "edit",
        "move",
        "split",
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
            action.add_argument(
                "--at",
                required=True,
                type=float,
                help="position in seconds on project timeline",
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
