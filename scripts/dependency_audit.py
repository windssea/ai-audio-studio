"""Rebuild the installed direct dependency and peer ledger after npm ci and Python setup."""

import importlib.metadata as md
import json
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parent.parent
pkg = json.loads((root / "package.json").read_text("utf8"))
rows = []
for group in ("dependencies", "devDependencies"):
    for name in pkg[group]:
        meta = json.loads(
            (root / "node_modules" / name / "package.json").read_text("utf8")
        )
        repo = meta.get("repository", "")
        if isinstance(repo, dict):
            repo = repo["url"]
        rows.append(
            dict(
                name=name,
                version=meta["version"],
                license=meta["license"],
                source=repo,
                scope=group,
                **(
                    {
                        "peers": meta.get("peerDependencies", {}),
                        "optionalPeers": list(meta.get("peerDependenciesMeta", {})),
                    }
                    if name.startswith("@waveform-playlist/") or name == "tone"
                    else {}
                ),
            )
        )
sources = {
    "fastapi": "fastapi/fastapi",
    "uvicorn": "Kludex/uvicorn",
    "httpx": "encode/httpx",
    "python-multipart": "Kludex/python-multipart",
    "numpy": "numpy/numpy",
    "pedalboard": "spotify/pedalboard",
    "opentimelineio": "AcademySoftwareFoundation/OpenTimelineIO",
    "faster-whisper": "SYSTRAN/faster-whisper",
    "python-dotenv": "theskumar/python-dotenv",
}
for line in (root / "requirements.in").read_text().splitlines():
    name = line.split("[")[0]
    meta = md.metadata(name)
    lic = meta.get("License-Expression") or meta.get("License")
    if name == "pedalboard":
        lic = "GPL-3.0 (upstream LICENSE)"
    rows.append(
        dict(
            name=name,
            version=md.version(name),
            license=lic,
            source="https://github.com/" + sources[name],
            scope="backend",
        )
    )
first = subprocess.check_output(["ffmpeg", "-version"], text=True).splitlines()[:3]
data = dict(direct=rows, ffmpegBuild=first)
(root / "docs/dependencies.json").write_text(
    json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf8"
)
