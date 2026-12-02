"""把本机录音加入独立的对白草稿工程，导出工程、混音 WAV 和素材来源清单。"""

import argparse
import json
import math
import os
from pathlib import Path
import shutil
import sys
import wave

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))
from scripts import studio


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input_audio", type=Path, help="工作台服务所在机器上的原始音频")
    parser.add_argument("--out", type=Path, required=True, help="交付目录，保留已有文件")
    parser.add_argument("--name", help="新工程名称，默认根据文件名生成")
    parser.add_argument("--url", default="http://127.0.0.1:17861", help="本地工作台地址")
    parser.add_argument("--seconds", type=float, help="只取开头的指定秒数，省略时使用完整录音")
    args = parser.parse_args()
    source = args.input_audio.expanduser().resolve()
    out = args.out.expanduser().resolve()
    url = args.url.rstrip("/")
    name = args.name if args.name is not None else f"{source.stem[:94]} · 初剪"
    if not source.is_file():
        parser.error(f"找不到音频文件：{source}")
    if out.exists() and not out.is_dir():
        parser.error("--out 需要是目录")
    for filename in ("timeline.json", "mix.wav", "licenses.csv"):
        if (out / filename).exists():
            parser.error(f"交付文件已存在：{out / filename}")
    if not 1 <= len(name.strip()) <= 100:
        parser.error("工程名需要 1 至 100 个字符")
    if args.seconds is not None and not (math.isfinite(args.seconds) and args.seconds > 0):
        parser.error("--seconds 必须是有限的正数")

    project_id = None
    try:
        api = url + "/api"
        asset = studio.call(api + "/assets/path", {"path": str(source)})
        frames = asset["samples"]
        if args.seconds is not None:
            if args.seconds > frames / studio.RATE:
                raise ValueError("--seconds 超过录音时长")
            frames = round(args.seconds * studio.RATE)
        if frames < 1:
            raise ValueError("剪辑区间至少需要一个采样")

        out.mkdir(parents=True, exist_ok=True)
        doc = studio.call(api + "/projects", {"name": name})
        project_id = doc["id"]
        project_api = f"{api}/projects/{project_id}"
        track = next((t for t in doc["tracks"] if t["role"] == "dialogue"), None)
        if track is None:
            raise ValueError("新工程缺少对白轨，请打开工程检查")
        # 新片段采用服务端默认的 0 dB、居中、无淡化及附加处理。
        add = {
            "type": "add", "asset": asset["id"], "track": track["id"],
            "name": asset["name"][:200], "start": 0, "sourceIn": 0, "sourceOut": frames,
        }
        edited = studio.call(project_api + "/ops", {"revision": doc["revision"], "ops": [add]})
        revision = edited["revision"]
        snapshot = studio.call(project_api + "/save")
        if snapshot["revision"] != revision:
            raise ValueError("保存前工程已被修改，请读取最新版本后继续")
        # 副本从交付目录解析相对路径。Windows 跨盘时保留绝对路径。
        try:
            media_ref = os.path.relpath(source, out)
        except ValueError:
            media_ref = str(source)
        snapshot["assets"][asset["id"]]["path"] = media_ref
        timeline = out / "timeline.json"
        with timeline.open("x", encoding="utf-8") as f:
            json.dump(snapshot, f, ensure_ascii=False, indent=2)
        files = {"timeline": str(timeline)}
        for kind, filename in (("wav", "mix.wav"), ("licenses", "licenses.csv")):
            job = studio.execute(argparse.Namespace(
                command="render", project=project_id, revision=revision,
                url=url, format=kind, wait=True,
            ))
            rendered = Path(job["file"])
            if not rendered.is_file() or not rendered.stat().st_size:
                raise ValueError(f"找不到有效的渲染结果：{rendered}")
            if kind == "wav":
                with wave.open(str(rendered), "rb") as wav:
                    if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth(), wav.getnframes()) != (studio.RATE, 2, 3, frames):
                        raise ValueError("WAV 的采样率、声道、位深或时长与工程不符")
            dest = out / filename
            with rendered.open("rb") as src, dest.open("xb") as target:
                shutil.copyfileobj(src, target)
            files[kind] = str(dest)
        print(json.dumps({"projectId": project_id, "revision": revision,
                          "url": f"{url}/?project={project_id}", "files": files}))
    except (studio.ApiError, OSError, ValueError, KeyError, wave.Error, KeyboardInterrupt) as exc:
        print(f"交付未完成：{exc or '已中断'}", file=sys.stderr)
        if project_id:
            print(f"可继续编辑现有工程 {project_id}：{url}/?project={project_id}", file=sys.stderr)
        return 3 if isinstance(exc, studio.ApiError) and exc.payload.get("status") == 409 else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
