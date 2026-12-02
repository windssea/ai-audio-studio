"""Read a real pre-v2 snapshot, restore an isolated copy and compare all media timing and mix fields."""

import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend.store import ROOT, docpath

for old in (ROOT / "projects").glob("*/timeline.json"):
    original = json.loads(old.read_text("utf8"))
    if original.get("schema") == 1 and any(
        c["track"] == "video" and original["assets"][c["asset"]]["audio"]
        for c in original["clips"]
    ):
        break
else:
    raise SystemExit("This check needs a v1 project with an audible container")
before = hashlib.sha256(old.read_bytes()).hexdigest()


def cli(*args):
    return json.loads(
        subprocess.check_output([sys.executable, "scripts/studio.py", *args])
    )


opened = cli("read", original["id"])
assert opened["schema"] == 2 and original["clips"] == opened["clips"]
with tempfile.TemporaryDirectory() as td:
    p = Path(td) / "timeline.json"
    p.write_bytes(old.read_bytes())
    restored = cli("open", str(p))
assert restored["clips"] == original["clips"]
for a in original["assets"].values():
    x = restored["assets"][a["id"]]
    assert (old.parent / a["path"]).resolve() == (
        docpath(restored["id"]).parent / x["path"]
    ).resolve()
assert all(
    t["role"] in {"audio", "dialogue", "ambience", "sfx", "foley", "bgm"}
    for t in restored["tracks"]
)
assert next(t for t in restored["tracks"] if t["id"] == "video")["role"] == "audio"
for old_t, new_t in zip(original["tracks"], restored["tracks"]):
    for key in ("id", "gain", "pan", "muted", "solo"):
        assert old_t[key] == new_t[key]
assert hashlib.sha256(old.read_bytes()).hexdigest() == before
report = dict(
    sourceSchema=1,
    restoredSchema=2,
    clipsPreserved=len(original["clips"]),
    sourcePathsPreserved=len(original["assets"]),
    oldFileUnmodified=True,
    oldContainerTrackRole="audio",
)
Path("test-results").mkdir(exist_ok=True)
Path("test-results/legacy.json").write_text(json.dumps(report, indent=2))
print(report)
