import asyncio
import io
import json
import shutil
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from fastapi import (
    FastAPI,
    File,
    Form,
    Request,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import asmr, demo, media, render, services
from .store import (
    LOCK,
    RATE,
    ROOT,
    asset,
    assets,
    check,
    commit,
    docpath,
    duration,
    new,
    public,
    read,
    uid,
    upgrade,
)

BASE = Path(__file__).resolve().parent.parent
sockets = {}
jobs = {}


@asynccontextmanager
async def lifespan(app):
    if not list((ROOT / "projects").glob("*/timeline.json")):
        await run_in_threadpool(demo.create)
    yield


app = FastAPI(title="AI Audio Studio", lifespan=lifespan)
app.add_middleware(
    TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "[::1]"]
)


@app.middleware("http")
async def origin_check(req: Request, next_handler):
    origin = req.headers.get("origin")
    if origin and urlsplit(origin).hostname not in ("localhost", "127.0.0.1", "::1"):
        return JSONResponse({"detail": "仅接受本机工作台请求"}, 403)
    return await next_handler(req)


@app.exception_handler(ValueError)
@app.exception_handler(KeyError)
@app.exception_handler(OSError)
@app.exception_handler(httpx.HTTPError)
async def invalid(req, e):
    return JSONResponse({"detail": str(e)[:1400]}, 400)


@app.get("/api/health")
def health():
    return {"app": "ai-audio-studio", "version": "1.0.0"}


@app.get("/api/skills")
def capabilities():
    return {
        "sampleRate": RATE,
        "skills": {
            "audio-director": ["read", "arrange"],
            "audio-editor": ["edit", "transcribe"],
            "sound-search": ["search", "match", "download"],
            "visual-editor": ["read", "edit"],
            "audio-render": ["export"],
        },
        "editTypes": [
            "insert-gap",
            "ripple-delete",
            "close-gap",
            "clips.move",
            "clip.replace-source",
            "track.add",
            "track.delete",
            "track.move",
            "add",
            "track",
            "clip",
            "split",
            "delete",
            "rename",
            "undo",
            "redo",
        ],
        "asmr": {
            "presets": [p["id"] for p in asmr.ASMR_PRESETS],
            "endpoints": [
                "/api/asmr/presets",
                "/api/projects/{pid}/asmr/analyze",
                "/api/projects/{pid}/asmr/quality",
                "/api/projects/{pid}/asmr/loop",
            ],
        },
    }


@app.get("/api/asmr/presets")
def asmr_presets():
    return {"presets": asmr.ASMR_PRESETS}


@app.post("/api/projects/{pid}/asmr/analyze")
async def asmr_analyze(pid: str, body: dict):
    d = read(pid)
    if body.get("revision") is not None:
        check(d, body["revision"])
    clip_id = body.get("clipId")
    if not clip_id:
        audio_clip = next(
            (c for c in d["clips"] if d["assets"][c["asset"]].get("audio")), None
        )
        if not audio_clip:
            raise ValueError("工程中没有可分析的音频片段")
        clip_id = audio_clip["id"]
    mode = body.get("mode", "raw")
    if mode not in ("raw", "processed"):
        raise ValueError("mode 须为 raw 或 processed")
    return await run_in_threadpool(asmr.analyze_asmr_clip, d, clip_id, mode)


@app.post("/api/projects/{pid}/asmr/quality")
async def asmr_quality(pid: str, body: dict):
    d = read(pid)
    if body.get("revision") is not None:
        check(d, body["revision"])
    clip_id = body.get("clipId")
    if not clip_id:
        audio_clip = next(
            (c for c in d["clips"] if d["assets"][c["asset"]].get("audio")), None
        )
        if not audio_clip:
            raise ValueError("工程中没有可质检的音频片段")
        clip_id = audio_clip["id"]
    c = next((x for x in d["clips"] if x["id"] == clip_id), None)
    if not c:
        raise ValueError("片段不存在")
    mode = body.get("mode", "auto")
    if mode == "auto":
        mode = "processed" if (c.get("asmr") and c["asmr"].get("enabled")) else "raw"
    if mode not in ("raw", "processed"):
        raise ValueError("mode 须为 auto、raw 或 processed")
    return await run_in_threadpool(asmr.analyze_asmr_clip, d, clip_id, mode)


@app.post("/api/projects/{pid}/asmr/loop")
async def asmr_loop(pid: str, body: dict):
    d = read(pid)
    add_to_timeline = bool(body.get("addToTimeline", False))
    if add_to_timeline or body.get("revision") is not None:
        check(d, body.get("revision"))
    clip_id = body.get("clipId")
    if not clip_id:
        raise ValueError("请指定 clipId")
    c = next((x for x in d["clips"] if x["id"] == clip_id), None)
    if not c:
        raise ValueError("片段不存在")
    repeats = body.get("repeats", 3)
    crossfade_ms = body.get("crossfadeMs", 150)
    apply_asmr = bool(body.get("applyAsmr", True))
    result = await run_in_threadpool(
        asmr.create_asmr_loop_asset, d, clip_id, repeats, crossfade_ms, apply_asmr
    )
    if add_to_timeline:
        from .store import end as clip_end

        track_id = body.get("track") or c["track"]
        start_sample = body.get("start")
        if start_sample is None:
            start_sample = clip_end(c)
        op = {
            "type": "add",
            "asset": result["asset"]["id"],
            "track": track_id,
            "start": int(start_sample),
            "name": result["asset"]["name"],
        }
        updated = await edit(pid, d["revision"], [op], "ASMR 无缝循环")
        result["document"] = updated
        result["revision"] = updated["revision"]
    return result


@app.get("/api/projects")
def projects():
    out = []
    for p in sorted(
        (ROOT / "projects").glob("*/timeline.json"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    ):
        d = read(p.parent.name)
        out.append(dict(id=d["id"], name=d["name"], revision=d["revision"]))
    return out


@app.post("/api/projects")
def create(body: dict):
    return new(body["name"])


@app.get("/api/projects/{pid}")
def state(pid: str):
    return public(read(pid))


@app.get("/api/projects/{pid}/save")
def save(pid: str):
    return JSONResponse(
        read(pid),
        headers={"Content-Disposition": 'attachment; filename="timeline.json"'},
    )


@app.post("/api/open")
def reopen(body: dict):
    p = Path(body["path"]).expanduser().resolve()
    if p.suffix.lower() != ".json":
        raise ValueError("请选择 timeline.json")
    incoming = json.loads(p.read_text("utf-8-sig"))
    incoming = upgrade(incoming)
    if incoming.get("sampleRate") != RATE:
        raise ValueError("不支持的工程格式")
    if p == docpath(incoming["id"]):
        return public(read(incoming["id"]))
    # Validate and re-register source references relative to the supplied file. Saved copies
    # can also resolve references using the original project folder on the same machine.
    from .store import modify, relative, sample, validate_clip, write
    from copy import deepcopy

    d = deepcopy(incoming)
    d["minimumDuration"] = sample(d.get("minimumDuration", 0))
    d["id"] = uid()
    d["name"] = str(incoming["name"])[:90] + "（恢复副本）"
    d["revision"] = 0
    d["_undo"], d["_redo"] = [], []
    d["lastEdit"] = "打开工程副本"
    for key, a in list(d["assets"].items()):
        src = p.parent / a["path"]
        if not src.exists():
            src = docpath(incoming["id"]).parent / a["path"]
        current = media.register(src, a["attribution"], a["name"], preserve_silent=True)
        current["path"] = relative(src.resolve(), docpath(d["id"]).parent)
        d["assets"].pop(key)
        d["assets"][current["id"]] = current
        for c in d["clips"]:
            if c["asset"] == key:
                c["asset"] = current["id"]
    from .store import ROLES

    ids = [t["id"] for t in d["tracks"]]
    if len(ids) != len(set(ids)) or any(t["role"] not in ROLES for t in d["tracks"]):
        raise ValueError("音轨 ID 或用途无效")
    for t in d["tracks"]:
        modify(
            d,
            {
                "type": "track",
                "id": t["id"],
                "set": {k: t[k] for k in ("gain", "pan", "solo", "muted")},
            },
        )
    for c in d["clips"]:
        validate_clip(d, c)
    with LOCK:
        write(d)
    return public(d)


async def notify(pid, doc):
    for ws in tuple(sockets.get(pid, ())):
        try:
            await ws.send_json(doc)
        except Exception:
            sockets[pid].discard(ws)


async def edit(pid, rev, ops, actor):
    d = await run_in_threadpool(commit, pid, rev, ops, actor)
    await notify(pid, d)
    return d


@app.post("/api/projects/{pid}/ops")
async def ops(pid: str, body: dict):
    return await edit(pid, body["revision"], body["ops"], "人工编辑")


@app.websocket("/ws/{pid}")
async def sync(ws: WebSocket, pid: str):
    if urlsplit(ws.headers.get("origin", "")).hostname not in (
        None,
        "127.0.0.1",
        "localhost",
        "::1",
    ):
        await ws.close(code=1008)
        return
    await ws.accept()
    sockets.setdefault(pid, set()).add(ws)
    try:
        await ws.send_json(public(read(pid)))
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        sockets[pid].discard(ws)


@app.get("/api/assets")
def library():
    return assets()


@app.post("/api/assets/path")
def import_path(body: dict):
    return media.register(
        Path(body.get("base") or Path.cwd()) / body["path"], body.get("attribution")
    )


@app.post("/api/assets/upload")
def upload(file: UploadFile = File(...), credit: str = Form("{}")):
    name = Path(file.filename or "").name
    if Path(name).suffix.lower() not in media.EXT:
        raise ValueError("不支持的媒体后缀")
    folder = ROOT / "assets" / uid()
    folder.mkdir()
    p = folder / name
    try:
        with p.open("wb") as f:
            shutil.copyfileobj(file.file, f, 1024 * 1024)
        return media.register(p, json.loads(credit))
    except Exception:
        p.unlink(missing_ok=True)
        raise


@app.get("/api/assets/{key}/media")
def raw(key: str):
    return FileResponse(media.audition_file(asset(key)))


@app.get("/api/assets/{key}/peaks.dat")
def peaks(key: str):
    return FileResponse(
        media.peaks(asset(key)),
        media_type="application/octet-stream",
        headers={"Cache-Control": "private, max-age=31536000, immutable"},
    )


@app.get("/api/projects/{pid}/preview")
def preview(pid: str, revision: int, start: int, count: int, original: str = ""):
    d = read(pid)
    check(d, revision)
    if start < 0 or not 0 < count <= RATE * 12:
        raise ValueError("试听范围无效")
    data = io.BytesIO()
    render.write_audio(d, data, start, count, original=original or None, depth=2)
    return Response(
        data.getvalue(),
        media_type="audio/wav",
        headers={"Cache-Control": "private, max-age=86400"},
    )


@app.get("/api/settings")
def settings():
    return services.status()


@app.post("/api/settings")
def set_settings(body: dict):
    return services.settings(body)


async def render_job(job, doc, kind):
    try:
        file = await run_in_threadpool(render.export, doc, kind)
        jobs[job].update(state="done", file=str(file), name=file.name)
    except Exception as e:
        jobs[job].update(state="failed", error=str(e))


@app.get("/api/jobs/{job}")
def job_state(job: str):
    return jobs[job]


@app.get("/api/jobs/{job}/file")
def result(job: str):
    j = jobs[job]
    if j["state"] != "done":
        raise ValueError("导出尚未完成")
    return FileResponse(j["file"], filename=j["name"])


@app.post("/api/projects/{pid}/skills/{skill}")
async def skill_call(pid: str, skill: str, body: dict):
    d = read(pid)
    check(d, body.get("revision"))
    action = body.get("action", "read")
    if skill == "visual-editor" and action == "read":
        return public(d)
    if skill in ("audio-editor", "visual-editor") and action == "edit":
        return await edit(pid, d["revision"], body["ops"], "外部 Agent · " + skill)
    if skill == "audio-editor" and action == "transcribe":
        return await run_in_threadpool(services.transcribe, d, body["selected"])
    if skill == "audio-director" and action == "read":
        return {
            "project": public(d),
            "library": assets(),
            "durationSamples": duration(d),
            "sampleRate": RATE,
        }
    if skill == "audio-director" and action == "arrange":
        return await edit(pid, d["revision"], body["ops"], "外部 Agent · 编排")
    if skill == "sound-search":
        if action == "match":
            return await run_in_threadpool(
                services.match, body["keywords"], body.get("seconds")
            )
        if action == "search":
            return await run_in_threadpool(
                services.search, body["provider"], body["query"]
            )
        if action == "download":
            return await run_in_threadpool(
                services.acquire, body["key"], body.get("original", False)
            )
    if skill == "audio-render" and action == "export":
        job = uid()
        jobs[job] = dict(state="running", revision=d["revision"], format=body["format"])
        asyncio.create_task(render_job(job, d, body["format"]))
        return {"job": job}
    raise ValueError("Skill 或动作无效")


if (BASE / "dist").exists():
    app.mount("/", StaticFiles(directory=BASE / "dist", html=True), name="studio")
