"""Fetch optional local weights from upstream at a pinned commit; never overwrites a verified file."""

import hashlib
import os
from pathlib import Path
import urllib.request
import json
import argparse


def download(url, path, digest):
    def sha(file):
        with file.open("rb") as stream:
            return hashlib.file_digest(stream, "sha256").hexdigest()

    if path.exists() and sha(path) == digest:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    urllib.request.urlretrieve(url, tmp)
    if sha(tmp) != digest:
        raise RuntimeError("Checksum mismatch for " + str(path))
    tmp.replace(path)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.parse_args()
    root = (
        Path(
            os.getenv("STUDIO_HOME")
            or Path(os.environ["LOCALAPPDATA"]) / "AI Audio Studio"
        )
        / "models"
    )
    manifest = json.loads(Path(__file__).with_name("models.json").read_text("utf8"))
    for row in manifest:
        print(row["path"], flush=True)
        download(row["url"], root / row["path"], row["sha256"])
