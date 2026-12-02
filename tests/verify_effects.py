"""Check effect routing, magnitude and bypass on the document edited in a browser."""

import copy
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
from backend.store import read, RATE
from backend.render import mix, normalization, processed

report = json.loads(Path("test-results/effects.json").read_text("utf8"))
d = read(report["project"])
amb = next(c for c in d["clips"] if c["track"] == "ambience")
bgm = next(c for c in d["clips"] if c["track"] == "bgm")
assert amb["denoise"] and amb["normalize"] and bgm["duck"] and bgm["pan"] == 0.4
measured = normalization(amb, processed(d, amb))


def rms(x):
    return np.sqrt(np.mean(x.astype(float) ** 2))


r = {}
for fx in ("denoise", "normalize"):
    bypass = copy.deepcopy(d)
    next(c for c in bypass["clips"] if c["track"] == "ambience")[fx] = False
    active = mix(d, 0, 2 * RATE, stem="ambience")
    dry = mix(bypass, 0, 2 * RATE, stem="ambience")
    diff = float(rms(active - dry))
    assert diff > 0.0001
    r[fx + "RmsDifference"] = diff
bypass = copy.deepcopy(d)
next(c for c in bypass["clips"] if c["track"] == "bgm")["duck"] = False
a = mix(d, 2 * RATE, RATE // 8, stem="bgm")
dry = mix(bypass, 2 * RATE, RATE // 8, stem="bgm")
duck_db = float(20 * np.log10(rms(a) / rms(dry)))
assert duck_db < -5
# Slicing during active ducking must yield the same samples as continuous mixing.
full = mix(d, RATE * 2, RATE, stem="bgm")
cut = mix(d, 2 * RATE + 3241, 13803, stem="bgm")
err = float(np.max(np.abs(cut - full[3241 : 3241 + 13803])))
assert err < 0.0001
r.update(
    normalizationGainDb=measured,
    duckDuringPulseDb=duck_db,
    seekVsContinuousMaxError=err,
    match=report["match"],
    director=report["director"],
)
Path("test-results/effects.json").write_text(
    json.dumps(r, indent=2, ensure_ascii=False), encoding="utf8"
)
print(r)
