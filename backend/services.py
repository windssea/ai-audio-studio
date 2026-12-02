import json
import os
import threading
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from dotenv import dotenv_values

from .media import FF, register, run
from .store import ROOT, RATE, assets, uid

CONFIG = ROOT / "settings.env"
CANDIDATES = {}
CFG_LOCK = threading.Lock()
DEFAULT_ASR = ROOT / "models" / "whisper-tiny"
FIELDS = {"STUDIO_WHISPER", "FREESOUND_TOKEN", "FREESOUND_OAUTH"}


def config():
    stored = dotenv_values(CONFIG)
    return {key: stored.get(key) or os.environ.get(key, "") for key in FIELDS}


def status():
    c = config()
    return dict(
        whisper=c["STUDIO_WHISPER"] or str(DEFAULT_ASR),
        whisperReady=Path(c["STUDIO_WHISPER"] or DEFAULT_ASR, "model.bin").is_file(),
        freesound=bool(c["FREESOUND_TOKEN"] or c["FREESOUND_OAUTH"]),
        oauth=bool(c["FREESOUND_OAUTH"]),
        home=str(ROOT),
    )


def settings(values):
    from dotenv import set_key

    if values.keys() - FIELDS:
        raise ValueError("配置字段无效")
    with CFG_LOCK:
        for k, v in values.items():
            if not isinstance(v, str) or "\n" in v or "\r" in v:
                raise ValueError("配置值无效")
            set_key(str(CONFIG), k, v)
    return status()


def match(keywords, seconds=None):
    """Rank actual available audio by matched terms, then by duration fit."""
    if (
        not isinstance(keywords, list)
        or not keywords
        or not all(isinstance(k, str) and k.strip() for k in keywords)
    ):
        raise ValueError("keywords 需要非空关键词数组")
    target = max(0, float(seconds or 0))
    found = []
    for a in assets():
        if not a["audio"]:
            continue
        title = a["name"].casefold()
        hits = [k for k in keywords if k.casefold() in title]
        if hits:
            length = a["samples"] / RATE
            found.append(
                {
                    **local_result(a),
                    "matched": hits,
                    "duration": length,
                    "durationDifference": abs(target - length) if target else 0,
                }
            )
    return sorted(found, key=lambda r: (-len(r["matched"]), r["durationDifference"]))[
        :32
    ]


def local_result(a):
    return dict(
        key=a["id"],
        asset=a["id"],
        name=a["name"],
        preview=f"/api/assets/{a['id']}/media",
        **a["attribution"],
    )


def fs_headers():
    c = config()
    if c["FREESOUND_OAUTH"]:
        return {"Authorization": "Bearer " + c["FREESOUND_OAUTH"]}
    if c["FREESOUND_TOKEN"]:
        return {"Authorization": "Token " + c["FREESOUND_TOKEN"]}
    raise ValueError("请在设置中填写 Freesound API Token；原件下载需 OAuth2 Bearer")


def search(provider, q):
    q = q.strip()
    if not q:
        raise ValueError("请输入检索词")
    if provider == "本地":
        return [
            local_result(a)
            for a in assets()
            if all(
                word.casefold()
                in (a["name"] + " " + a["attribution"]["provider"]).casefold()
                for word in q.split()
            )
        ][:60]
    if provider == "Freesound":
        r = httpx.get(
            "https://freesound.org/apiv2/search/",
            params={
                "query": q,
                "page_size": 12,
                "fields": "id,name,username,license,url,previews,download",
            },
            headers=fs_headers(),
            timeout=25,
        )
    elif provider == "Openverse":
        r = httpx.get(
            "https://api.openverse.org/v1/audio/",
            params={"q": q, "page_size": 12},
            headers={"User-Agent": "AI-Audio-Studio/1.0"},
            timeout=25,
        )
    else:
        raise ValueError("搜索来源无效")
    if r.status_code != 200:
        raise ValueError(
            f"{provider} HTTP {r.status_code}"
            + ("，请稍后重试" if r.status_code == 429 else "，请检查网络或授权")
        )
    results = []
    for s in r.json()["results"]:
        if provider == "Freesound":
            prev = s.get("previews", {}).get("preview-hq-mp3", "")
            row = dict(
                name=s["name"],
                creator=s["username"],
                source=s["url"],
                license=s["license"],
                licenseUrl=s["license"],
                preview=prev,
                download=s.get("download"),
                variant="Freesound MP3 预览",
            )
        else:
            linked = s.get("url") or ""
            is_preview = "/previews/" in urlsplit(linked).path
            row = dict(
                name=s.get("title") or s["id"],
                creator=s.get("creator") or "",
                source=s["foreign_landing_url"],
                license=" ".join(
                    filter(None, [s["license"], s.get("license_version")])
                ),
                licenseUrl=s.get("license_url") or "",
                preview=linked,
                download=None,
                variant="Openverse · Freesound MP3 预览"
                if is_preview and s.get("source") == "freesound"
                else "Openverse 索引的源站音频",
            )
        key = uid()
        row.update(provider=provider, key=key)
        CANDIDATES[key] = row
        results.append(row)
    return results


def acquire(key, original):
    r = CANDIDATES.get(key)
    if not r:
        raise ValueError("候选已过期，请重新搜索")
    url = r["preview"]
    headers = {}
    variant = r["variant"]
    if original:
        if r["provider"] != "Freesound" or not config()["FREESOUND_OAUTH"]:
            raise ValueError("Freesound 原件下载需要 OAuth2")
        url = r["download"]
        headers = fs_headers()
        variant = "Freesound OAuth 原件"
    if not url or urlsplit(url).scheme not in ("https", "http"):
        raise ValueError("候选没有可用的音频地址")
    for existing in assets():
        credit = existing["attribution"]
        if (
            credit.get("mediaUrl") == url
            and credit.get("variant") == variant
            and all(
                credit.get(k) == r.get(k)
                for k in ("source", "provider", "license", "creator")
            )
            and (ROOT / existing["path"]).is_file()
        ):
            return existing
    # Probe container, do not trust a media extension or API content type.
    tmp = ROOT / "assets" / (uid() + ".download")
    try:
        with httpx.stream(
            "GET", url, headers=headers, follow_redirects=True, timeout=40
        ) as stream:
            if stream.status_code != 200:
                raise ValueError(f"下载失败 HTTP {stream.status_code}")
            with tmp.open("wb") as f:
                for chunk in stream.iter_bytes():
                    f.write(chunk)
        data = json.loads(
            run(["ffprobe", "-v", "error", "-show_format", "-of", "json", tmp])
        )
        ext = data["format"]["format_name"].split(",")[0]
        ext = {"mov": "m4a", "matroska": "webm", "aiff": "aif"}.get(ext, ext)
        from .media import EXT

        if "." + ext not in EXT:
            raise ValueError("候选文件未能识别为支持的媒体")
        path = tmp.with_suffix("." + ext)
        tmp.replace(path)
        attr = {
            k: r[k] for k in ("creator", "source", "license", "licenseUrl", "provider")
        }
        attr["mediaUrl"] = url
        return register(path, {**attr, "variant": variant}, r["name"])
    finally:
        tmp.unlink(missing_ok=True)


@lru_cache(maxsize=1)
def whisper(path):
    from faster_whisper import WhisperModel

    return WhisperModel(path, device="cpu", compute_type="int8", local_files_only=True)


def transcribe(doc, clip):
    from .render import source
    import numpy as np

    c = next((x for x in doc["clips"] if x["id"] == clip), None)
    if not c:
        raise ValueError("请先选择对白片段")
    path = config()["STUDIO_WHISPER"] or str(DEFAULT_ASR)
    if not Path(path, "model.bin").is_file():
        raise ValueError("请在设置中填写本地 CTranslate2 Whisper 模型目录")
    raw = run(
        FF
        + [
            "-ss",
            str(c["sourceIn"] / RATE),
            "-i",
            source(doc, c),
            "-t",
            str((c["sourceOut"] - c["sourceIn"]) / RATE),
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "f32le",
            "pipe:1",
        ]
    )
    samples = np.frombuffer(raw, dtype="<f4").copy()
    seg, info = whisper(path).transcribe(samples, beam_size=3, vad_filter=True)
    return dict(
        language=info.language,
        segments=[
            dict(
                start=c["start"] / RATE + x.start,
                end=c["start"] / RATE + x.end,
                text=x.text,
            )
            for x in seg
        ],
    )
