"""End-to-end verification for the ASMR Audio Optimizer system (DSP, Analysis, Loop, CLI, Skills, Playwright UI).

Runs against an isolated temporary STUDIO_HOME and ephemeral port (default 17882),
leaving main data and ports 17861/17866/17868 completely untouched.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import multiprocessing
import os
import re
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path
from urllib.request import urlopen

import numpy as np
import yaml

ROOT = Path(__file__).resolve().parents[1]
RATE = 48000
sys.path.insert(0, str(ROOT))
from scripts.studio import call


def _serve(home: str, port: int) -> None:
    os.environ["STUDIO_HOME"] = home
    import uvicorn

    uvicorn.run(
        "backend.app:app",
        host="127.0.0.1",
        port=port,
        log_level="warning",
    )


def wait_server(url: str, timeout: float = 25.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urlopen(url + "/api/health", timeout=1.5) as resp:
                if json.load(resp).get("app") == "ai-audio-studio":
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Isolated Studio server did not start at {url}")


def synthesize_asmr_fixture(path: Path) -> None:
    """Synthesize a 10-second 48kHz stereo ASMR test WAV containing:
    - Continuous subtle noise floor + 28 Hz handling rumble
    - 0.5-2.2s: Whisper-like close modulated mid/breath voice (left-biased stereo)
    - 2.4-3.3s: Natural silence/room-tone pause
    - 3.5-5.2s: Crisp tapping impulses (right-biased stereo)
    - 5.5-8.2s: Continuous high-frequency stereo brushing texture (loopable candidate)
    - 8.6-8.75s: Sudden anomaly pop/bump spike (~ -0.5 dBFS)
    - 9.0-10.0s: Quiet room tail
    """
    rng = np.random.default_rng(42)
    dur = 10.0
    n = int(RATE * dur)
    t = np.arange(n, dtype=np.float64) / RATE

    # Base stereo uncorrelated soft room floor (~ -48 dBFS) + 28 Hz handling rumble (~ -22 dBFS)
    floor = rng.standard_normal((n, 2)) * 0.0035
    rumble = 0.095 * np.sin(2.0 * math.pi * 28.0 * t)
    sig = floor.copy()
    sig[:, 0] += rumble * 1.0
    sig[:, 1] += rumble * 0.85

    def band_noise(length: int, f_lo: float, f_hi: float) -> np.ndarray:
        x = rng.standard_normal(length)
        n_fft = 1 << (length - 1).bit_length()
        freqs = np.fft.rfftfreq(n_fft, d=1.0 / RATE)
        spec = np.fft.rfft(x, n=n_fft)
        mask = (freqs >= f_lo) & (freqs <= f_hi)
        spec[~mask] = 0.0
        y = np.fft.irfft(spec, n=n_fft)[:length]
        y /= max(np.std(y), 1e-6)
        return y

    # 1. Whisper (0.5s - 2.2s): voice/breath band 450-3200 Hz modulated at ~4.5 Hz, left-leaning stereo
    a, b = int(0.5 * RATE), int(2.2 * RATE)
    m = b - a
    tw = np.arange(m) / RATE
    mod = 0.55 + 0.45 * np.sin(2.0 * math.pi * 4.5 * tw)
    env = np.sin(math.pi * np.linspace(0, 1, m)) ** 0.4
    w_l = band_noise(m, 450, 2600) * 0.045 * mod * env
    w_r = (0.55 * w_l + 0.45 * band_noise(m, 550, 2900) * 0.032 * mod * env) * 0.72
    sig[a:b, 0] += w_l
    sig[a:b, 1] += w_r

    # 2. Tapping (3.5s - 5.2s): 5 crisp taps with fast attack & exponential decay, right-leaning stereo
    for tap_t in (3.55, 3.92, 4.30, 4.68, 5.02):
        idx = int(tap_t * RATE)
        tap_len = int(0.065 * RATE)
        tt = np.arange(tap_len) / RATE
        decay = np.exp(-tt / 0.011)
        tone = (
            0.55 * np.sin(2.0 * math.pi * 1650.0 * tt)
            + 0.30 * np.sin(2.0 * math.pi * 3100.0 * tt)
            + 0.25 * rng.standard_normal(tap_len)
        ) * decay
        hit = tone * 0.24
        sig[idx : idx + tap_len, 0] += hit * 0.55
        sig[idx : idx + tap_len, 1] += hit * 1.0

    # 3. Brushing (5.5s - 8.2s): steady broadband high-frequency friction (2800-11500 Hz), wide stereo
    a, b = int(5.5 * RATE), int(8.2 * RATE)
    m = b - a
    env = np.ones(m)
    ramp = int(0.12 * RATE)
    env[:ramp] = np.linspace(0, 1, ramp)
    env[-ramp:] = np.linspace(1, 0, ramp)
    b_l = band_noise(m, 2800, 11500) * 0.048 * env
    b_r = band_noise(m, 3000, 11800) * 0.046 * env
    sig[a:b, 0] += b_l
    sig[a:b, 1] += b_r

    # 4. Anomaly pop/bump spike (8.60s - 8.74s): sudden loud burst near -0.5 dBFS
    a, b = int(8.60 * RATE), int(8.74 * RATE)
    m = b - a
    ta = np.arange(m) / RATE
    burst = (
        0.72 * np.sin(2.0 * math.pi * 340.0 * ta)
        + 0.38 * rng.standard_normal(m)
    ) * np.exp(-ta / 0.045)
    burst = np.clip(burst, -0.94, 0.94)
    sig[a:b, 0] += burst * 0.94
    sig[a:b, 1] += burst * 0.88

    sig = np.clip(sig, -0.98, 0.98).astype(np.float32)
    pcm = (sig * 32767.0).round().astype("<i2")
    with wave.open(str(path), "wb") as wf:
        wf.setparams((2, 2, RATE, 0, "NONE", "not compressed"))
        wf.writeframes(pcm.tobytes())


def read_wav_float(path: Path | io.BytesIO) -> tuple[np.ndarray, int, int]:
    with wave.open(str(path) if isinstance(path, Path) else path, "rb") as wf:
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        sr = wf.getframerate()
        raw = wf.readframes(wf.getnframes())
    if sw == 2:
        arr = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif sw == 3:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        padded = np.zeros((len(b), 4), dtype=np.uint8)
        padded[:, 1:] = b
        arr = (padded.view("<i4").ravel() >> 8).astype(np.float32) / 8388608.0
    else:
        raise ValueError(f"Unsupported sample width {sw}")
    return arr.reshape(-1, ch), sr, ch


def band_rms_db(stereo: np.ndarray, sr: int, f_lo: float, f_hi: float) -> float:
    mono = 0.5 * (stereo[:, 0].astype(np.float64) + stereo[:, 1].astype(np.float64))
    n_fft = 1 << (len(mono) - 1).bit_length()
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
    spec = np.fft.rfft(mono, n=n_fft)
    mask = (freqs >= f_lo) & (freqs <= f_hi)
    energy = float(np.sum(np.abs(spec[mask]) ** 2)) / max(len(mono) * n_fft, 1)
    return 10.0 * math.log10(max(energy, 1e-16))


def verify_skills_and_links() -> dict:
    skills_dir = ROOT / ".agents" / "skills"
    skill_files = sorted(skills_dir.glob("*/SKILL.md"))
    names = []
    for sf in skill_files:
        text = sf.read_text(encoding="utf-8")
        m = re.match(r"^---\r?\n(.*?)\r?\n---", text, re.S)
        assert m, f"Missing YAML frontmatter in {sf}"
        fm = yaml.safe_load(m.group(1))
        assert isinstance(fm, dict) and fm.get("name") and fm.get("description"), (
            f"Invalid YAML frontmatter in {sf}: {fm}"
        )
        assert fm["name"] == sf.parent.name, (
            f"Skill name {fm['name']} != folder {sf.parent.name}"
        )
        names.append(fm["name"])
    expected_13 = {
        "audio-director",
        "audio-editor",
        "audio-production-skill",
        "audio-render",
        "audio-script-standardizer",
        "deepfilternet",
        "ffmpeg-skill",
        "free-audio",
        "sound-search",
        "visual-editor",
        "whisperx",
        "asmr-audio-optimizer",
        "asmr-foley-designer",
    }
    assert set(names) == expected_13, f"Expected 13 skills {expected_13}, found {set(names)}"

    # Check relative file links in README, AGENTS, TECHNICAL_PLAN, and bundled studio skills
    docs_to_check = [
        ROOT / "README.md",
        ROOT / "AGENTS.md",
        ROOT / "docs" / "TECHNICAL_PLAN.md",
        skills_dir / "asmr-audio-optimizer" / "SKILL.md",
        skills_dir / "asmr-foley-designer" / "SKILL.md",
        skills_dir / "audio-script-standardizer" / "SKILL.md",
        skills_dir / "audio-script-standardizer" / "references" / "standard-spec.md",
    ]
    checked_links = 0
    for doc_file in docs_to_check:
        content = doc_file.read_text(encoding="utf-8")
        for target in re.findall(r"\[[^\]]+\]\(([^)]+)\)", content):
            if target.startswith(("http://", "https://", "#", "mailto:")):
                continue
            rel = target.split("#", 1)[0]
            if not rel:
                continue
            resolved = (doc_file.parent / rel).resolve()
            assert resolved.exists(), f"Broken link in {doc_file}: {target} -> {resolved}"
            checked_links += 1
    return {"skillCount": len(names), "skills": names, "checkedLinks": checked_links}


def run_verification(port: int, output_dir: Path) -> dict:
    from backend.asmr import _estimate_true_peak_db

    output_dir.mkdir(parents=True, exist_ok=True)
    skill_report = verify_skills_and_links()

    with tempfile.TemporaryDirectory(prefix="studio-asmr-verify-") as tmpdir:
        work = Path(tmpdir)
        home = work / "studio_home"
        home.mkdir()
        proc = multiprocessing.Process(
            target=_serve, args=(str(home), port), daemon=True
        )
        proc.start()
        url = f"http://127.0.0.1:{port}"
        try:
            wait_server(url)

            def cli(*args, status: int = 0):
                res = subprocess.run(
                    [sys.executable, str(ROOT / "scripts/studio.py"), "--url", url, *map(str, args)],
                    capture_output=True,
                    encoding="utf-8",
                    timeout=180,
                )
                assert res.returncode == status, (
                    f"CLI failed (expected {status}, got {res.returncode}): {args}\n"
                    f"STDOUT: {res.stdout}\nSTDERR: {res.stderr}"
                )
                return json.loads(res.stdout)

            # 1. Verify presets & skills endpoint
            skills_info = cli("skills")
            assert set(skills_info["asmr"]["presets"]) == {
                "whisper", "tapping", "satisfying", "brushing", "sleep", "binaural"
            }
            assert "asmr-audio-optimizer" in skills_info["localSkills"]
            assert "asmr-foley-designer" in skills_info["localSkills"]
            assert "audio-script-standardizer" in skills_info["localSkills"]
            presets_res = cli("asmr-presets")
            assert len(presets_res["presets"]) == 6

            # 2. Synthesize stereo ASMR fixture & create project
            fixture_wav = output_dir / "asmr_fixture_stereo.wav"
            synthesize_asmr_fixture(fixture_wav)
            asset = cli("import-asset", fixture_wav)
            proj = cli("new", "ASMR 优化自动化验收")
            pid = proj["id"]
            added = cli(
                "edit",
                pid,
                "--revision",
                0,
                "--input",
                "-",
                status=0,
            ) if False else None
            ops_file = work / "add.json"
            ops_file.write_text(
                json.dumps([
                    {
                        "type": "add",
                        "asset": asset["id"],
                        "track": "dialogue",
                        "start": 0,
                        "name": "ASMR 综合测试素材",
                    }
                ]),
                encoding="utf-8",
            )
            doc = cli("edit", pid, "--revision", 0, "--input", ops_file)["document"]
            clip_id = doc["clips"][0]["id"]
            rev = doc["revision"]

            # 3. Run ASMR Analysis & verify real detections
            an = cli("asmr-analyze", pid, clip_id)
            cats = {m["category"] for m in an["markers"]}
            print("Detected categories:", sorted(cats), "Summary:", an["summary"])
            for required_cat in ("whisper", "tapping", "brushing", "anomaly"):
                assert required_cat in cats, f"Missing expected trigger category {required_cat}: {cats}"
            assert an["metrics"]["channels"] == 2
            assert an["metrics"]["truePeakDb"] > -2.0, f"Fixture should have loud pop spike: {an['metrics']}"
            assert an["metrics"]["stereoCorrelation"] < 0.9, f"Fixture must be genuine stereo: {an['metrics']}"
            assert any(
                chk["id"] in ("true_peak", "sudden_spike") and chk["status"] in ("warn", "fail")
                for chk in an["quality"]["checks"]
            ), "Expected anomaly/true-peak alert in raw quality report"

            # Raw baseline measurement
            raw_render = Path(cli("render", pid, "wav", "--revision", rev, "--wait")["file"])
            raw_audio, raw_sr, raw_ch = read_wav_float(raw_render)
            assert raw_sr == RATE and raw_ch == 2
            raw_tp = _estimate_true_peak_db(raw_audio)
            raw_rumble = band_rms_db(raw_audio, RATE, 18.0, 36.0)

            # 4. Test sleep, whisper, tapping presets & verify DSP metrics + stereo preservation
            preset_metrics = {}
            for preset_name, expected_tp_ceil in (("sleep", -3.7), ("whisper", -2.7), ("tapping", -2.7)):
                applied = cli("asmr-apply", pid, clip_id, "--revision", rev, "--preset", preset_name)
                rev = applied["revision"]
                wav_path = Path(cli("render", pid, "wav", "--revision", rev, "--wait")["file"])
                aud, sr, ch = read_wav_float(wav_path)
                assert sr == RATE and ch == 2
                tp = _estimate_true_peak_db(aud)
                rumble = band_rms_db(aud, RATE, 18.0, 36.0)
                lr_diff_rms = float(np.sqrt(np.mean((aud[:, 0] - aud[:, 1]) ** 2)))
                corr = float(np.corrcoef(aud[:, 0], aud[:, 1])[0, 1])

                assert tp <= expected_tp_ceil, f"{preset_name}: True Peak {tp:.2f} > {expected_tp_ceil}"
                assert rumble < raw_rumble - 7.5, (
                    f"{preset_name}: 28Hz rumble not attenuated enough ({rumble:.1f} vs raw {raw_rumble:.1f})"
                )
                assert lr_diff_rms > 0.002 and corr < 0.95, (
                    f"{preset_name}: Stereo/binaural collapsed! lr_diff={lr_diff_rms:.5f}, corr={corr:.3f}"
                )

                # Verify A/B preview: original=<clip_id> bypasses ASMR, mix applies ASMR
                with urlopen(f"{url}/api/projects/{pid}/preview?revision={rev}&start={int(8.55 * RATE)}&count={int(0.35 * RATE)}") as r_mix:
                    mix_seg, _, _ = read_wav_float(io.BytesIO(r_mix.read()))
                with urlopen(f"{url}/api/projects/{pid}/preview?revision={rev}&start={int(8.55 * RATE)}&count={int(0.35 * RATE)}&original={clip_id}") as r_orig:
                    orig_seg, _, _ = read_wav_float(io.BytesIO(r_orig.read()))
                assert float(np.max(np.abs(orig_seg))) > float(np.max(np.abs(mix_seg))) + 0.15, (
                    f"{preset_name}: Expected original preview peak > ASMR-limited mix peak"
                )

                qa = cli("asmr-quality", pid, clip_id, "--mode", "auto")
                assert qa["mode"] == "processed"
                assert qa["metrics"]["truePeakDb"] <= expected_tp_ceil + 0.2

                preset_metrics[preset_name] = {
                    "truePeakDb": round(tp, 2),
                    "rumbleDropDb": round(raw_rumble - rumble, 2),
                    "stereoCorr": round(corr, 3),
                    "lrDiffRms": round(lr_diff_rms, 5),
                    "qaScore": qa["quality"]["score"],
                }

            # Verify 409 conflict returns exit code 3 with currentRevision
            conflict = cli("asmr-apply", pid, clip_id, "--revision", 0, "--preset", "whisper", status=3)
            assert conflict["currentRevision"] == rev

            # Verify single-step undo rolls back tapping -> whisper -> sleep -> raw
            for _ in range(3):
                undone = cli("undo", pid, "--revision", rev)
                rev = undone["revision"]
            after_undo = cli("read", pid)
            assert "asmr" not in after_undo["clips"][0], "Expected undo to remove asmr config completely"

            # 5. Test Seamless Loop generator
            loop_res = cli(
                "asmr-loop",
                pid,
                clip_id,
                "--repeats",
                3,
                "--crossfade-ms",
                150,
                "--add-to-timeline",
                "--revision",
                rev,
            )
            assert loop_res["seamCheck"]["passed"] is True, f"Seam check failed: {loop_res}"
            expected_loop_dur = round(10.0 * 3 - 0.15 * 2, 2)
            assert abs(loop_res["durationSec"] - expected_loop_dur) < 0.05, loop_res
            rev = loop_res["revision"]

            # Cleanly undo the loop clip add so UI test starts with a crisp single-clip 10s view
            rev = cli("undo", pid, "--revision", rev)["revision"]

            # 6. Playwright browser verification + evidence screenshots
            ui_proc = subprocess.run(
                ["node", str(ROOT / "tests/asmr_ui.mjs"), f"{url}/?project={pid}", str(output_dir)],
                capture_output=True,
                encoding="utf-8",
                timeout=120,
            )
            assert ui_proc.returncode == 0, (
                f"Playwright ASMR UI test failed:\nSTDOUT: {ui_proc.stdout}\nSTDERR: {ui_proc.stderr}"
            )
            ui_result = json.loads(ui_proc.stdout.strip().splitlines()[-1])

            summary = {
                "ok": True,
                "skills": skill_report,
                "rawMetrics": {
                    "truePeakDb": round(raw_tp, 2),
                    "rumble28HzDb": round(raw_rumble, 2),
                    "detectedSummary": an["summary"],
                },
                "presetMetrics": preset_metrics,
                "loopResult": {
                    "name": loop_res["asset"]["name"],
                    "durationSec": loop_res["durationSec"],
                    "seamCheck": loop_res["seamCheck"],
                },
                "uiResult": ui_result,
                "screenshots": sorted(p.name for p in output_dir.glob("*.png")),
            }
            (output_dir / "summary.json").write_text(
                json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            return summary
        finally:
            proc.terminate()
            proc.join(timeout=5)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=17882)
    parser.add_argument(
        "--out",
        type=Path,
        default=ROOT / "test-results" / "asmr-verify",
    )
    args = parser.parse_args()
    report = run_verification(args.port, args.out)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
