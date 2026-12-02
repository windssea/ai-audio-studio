import io
import json
import subprocess
import wave
import zipfile
from pathlib import Path

import numpy as np
import opentimelineio as otio

r = json.loads(Path("test-results/twelve.json").read_text("utf8"))
files = r["outputs"]
with zipfile.ZipFile(files["stems"]) as archive:
    names = archive.namelist()
    assert len(names) == 12 and len(set(names)) == 12

    def samples(name):
        with wave.open(io.BytesIO(archive.read(name))) as f:
            assert f.getsampwidth() == 3 and f.getnchannels() == 2
            b = (
                np.frombuffer(f.readframes(f.getnframes()), np.uint8)
                .reshape(-1, 3)
                .astype(np.int32)
            )
            return ((b[:, 0] << 8) + (b[:, 1] << 16) + (b[:, 2] << 24)).reshape(
                -1, 2
            ) / 2147483648.0

    stems = [samples(n) for n in names]

    def decoded(key):
        return np.frombuffer(
            subprocess.check_output(
                ["ffmpeg", "-v", "error", "-i", files[key], "-f", "f32le", "pipe:1"]
            ),
            "<f4",
        ).reshape(-1, 2)

    solo = decoded("solo")
    full = decoded("wav")
    assert np.max(np.abs(solo - stems[-1])) < 1.3e-7
    assert np.max(np.abs(full - solo)) > 0.1 and np.max(np.abs(solo)) > 0.01
    assert len(full) == len(solo) == len(stems[-1])
    assert all(np.count_nonzero(stems[n]) == 0 for n in [1, 3, 4, 6, 7, 8, 9, 10])

    def onsets(x):
        mask = (np.abs(x[:, 0]) > 0.02).nonzero()[0]
        return [
            round(float(k) / 48000, 4) for k in mask[np.r_[True, np.diff(mask) > 2400]]
        ]

    pulses = [onsets(stems[0]), onsets(stems[5])]
    assert np.allclose(pulses, [[0.95], [3.45]], atol=0.001)
tl = otio.adapters.read_from_file(files["otio"])
assert len(tl.tracks) == 12 and all(t.kind == "Audio" for t in tl.tracks)
last = tl.tracks[-1]
c = next(iter(last.find_clips()))
assert (
    last.metadata["aiAudioStudio"]["id"] == r["lastTrack"]["id"]
    and c.range_in_parent().start_time.value == 144000
)
assert (
    c.source_range.start_time.value == 96000 and c.source_range.duration.value == 144000
)
r["audio"] = {
    "samples": len(full),
    "stemNames": names,
    "otioTracks": len(tl.tracks),
    "lastTrack": last.name,
    "lastClipAtSamples": 144000,
    "lastSourceIn": 96000,
    "soloVsLastStemMaxError": float(np.max(np.abs(solo - stems[-1]))),
    "pulseOnsetsSeconds": pulses,
}
r.pop("outputs")
Path("test-results/multitrack.json").write_text(
    json.dumps(r, ensure_ascii=False, indent=2), encoding="utf8"
)
print(r["audio"])
