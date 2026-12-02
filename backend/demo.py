"""Original CC0 synthesized audio library. No imported recordings."""

import wave
import numpy as np

from .media import register
from .store import RATE, ROOT, commit, new


def create(project_name="信号花园 · 声音编排"):
    folder = ROOT / "assets" / "信号花园"
    folder.mkdir(exist_ok=True)
    attrs = dict(
        provider="内置合成库",
        creator="AI Audio Studio",
        license="CC0 1.0",
        source="本工程 backend/demo.py",
        licenseUrl="https://creativecommons.org/publicdomain/zero/1.0/",
        variant="本地算法生成",
    )
    t = np.arange(12 * RATE) / RATE
    rng = np.random.default_rng(41)
    phase = t % 2
    notes = np.array([130.8128, 146.8324, 110, 123.471, 130.8128, 98])[
        np.minimum((t / 2).astype(int), 5)
    ]
    harmonic = (
        np.sin(2 * np.pi * notes * phase)
        + 0.45 * np.sin(3 * np.pi * notes * phase)
        + 0.26 * np.sin(4 * np.pi * notes * phase)
    )
    signals = [
        ("双秒同步脉冲", np.sin(t * 2 * np.pi * 1100) * (phase < 0.08) * 0.30),
        (
            "潮汐 · 低频底色",
            np.convolve(rng.normal(size=len(t)), np.ones(90) / 90, "same")
            * (0.18 + 0.13 * np.sin(t * 0.7)),
        ),
        ("玻璃 · 轻触", np.sin(t * 2 * np.pi * 718) * np.exp(-14 * (t % 0.72)) * 0.16),
        (
            "上行 · 扫频",
            0.13
            * np.sin(2 * np.pi * (110 * t + 35 * t * t))
            * np.minimum(t, 1)
            * np.exp(-0.18 * t),
        ),
        (
            "呼吸 · 和弦",
            0.12 * harmonic * np.minimum(phase * 9, 1) * np.exp(-phase * 1.8),
        ),
    ]
    library = []
    for name, signal in signals:
        p = folder / (name + ".wav")
        if not p.exists():
            with wave.open(str(p), "wb") as f:
                f.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
                f.writeframes((signal * 32767).astype("<i2").tobytes())
        library.append(register(p, attrs))
    d = new(project_name)
    ops = []
    for idx, (track, start, si, so) in enumerate(
        [
            ("dialogue", 0, 0, 6),
            ("ambience", 0, 0, 12),
            ("foley", 2, 0, 3.2),
            ("sfx", 6.5, 0, 3.4),
            ("bgm", 0.7, 0, 11.3),
        ]
    ):
        ops.append(
            dict(
                type="add",
                track=track,
                asset=library[idx]["id"],
                start=round(start * RATE),
                sourceIn=round(si * RATE),
                sourceOut=round(so * RATE),
            )
        )
    return commit(d["id"], 0, ops, "创建合成声音示例")
