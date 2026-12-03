"""ASMR-specific non-destructive audio optimizer, trigger analyzer, quality checker, and seamless loop engine.

Runs 100% offline with pure NumPy + Pedalboard + FFmpeg (gracefully uses SciPy if installed, never requires it).
Core ASMR design rules:
- Never remove silence or breathing by default.
- Never apply hard noise gates or aggressive broadcast vocal enhancers.
- Preserve original stereo/binaural phase and inter-channel cues by default (stereo-linked processing).
- Never double-apply spatialization/HRTF when protectBinaural is enabled.
"""

from __future__ import annotations

import copy
import hashlib
import json
import math
import re
import wave
from pathlib import Path
from typing import Any

import numpy as np
from pedalboard import Compressor, Gain, Limiter

from .media import FF, cache_lock, register, run
from .store import RATE, ROOT, bounded, docpath, item, uid

# Optional SciPy support with zero mandatory dependency
try:  # pragma: no cover
    import scipy.signal as _scipy_signal  # type: ignore
except Exception:  # pragma: no cover
    _scipy_signal = None


ASMR_MARKER_CATEGORIES = (
    "whisper",
    "tapping",
    "brushing",
    "silence",
    "anomaly",
    "loopable",
)

MARKER_LABELS = {
    "whisper": "耳语",
    "tapping": "敲击",
    "brushing": "摩擦",
    "silence": "留白",
    "anomaly": "异常",
    "loopable": "可循环",
}

ASMR_PRESETS: list[dict[str, Any]] = [
    {
        "id": "whisper",
        "name": "耳语型（Whisper ASMR）",
        "shortName": "耳语型",
        "tag": "人声近场",
        "summary": "保留耳语柔和质感与自然呼吸，轻度压制底噪并动态柔化高频齿音",
        "highlights": [
            "轻度降噪 3 dB，保留自然呼吸与口腔微细节",
            "高通 45 Hz 过滤低频喷麦，动态柔化齿音",
            "温和压缩 1.3:1 · 真峰值 -3 dBTP · 目标 -23 LUFS",
        ],
        "config": {
            "enabled": True,
            "preset": "whisper",
            "denoiseDb": 3,
            "highpassHz": 45,
            "compressionRatio": 1.3,
            "truePeakDb": -3,
            "targetLufs": -23,
            "crossfadeMs": 120,
            "protectBinaural": True,
            "preserveSilence": True,
            "preserveTransients": True,
            "spatial": {"enabled": False, "azimuth": 0, "distance": 1.0},
        },
    },
    {
        "id": "tapping",
        "name": "敲击型（Tapping ASMR）",
        "shortName": "敲击型",
        "tag": "清脆瞬态",
        "summary": "保留清脆敲击瞬态起音与木质/玻璃质感，温和限制异常尖峰",
        "highlights": [
            "轻度降噪 2 dB + 高通 40 Hz，底噪洁净不损余韵",
            "慢启动温和压缩 1.2:1，完整保留敲击瞬态冲击",
            "真峰值 -3 dBTP 限制异常爆音 · 交叉淡化 40 ms",
        ],
        "config": {
            "enabled": True,
            "preset": "tapping",
            "denoiseDb": 2,
            "highpassHz": 40,
            "compressionRatio": 1.2,
            "truePeakDb": -3,
            "targetLufs": -22,
            "crossfadeMs": 40,
            "protectBinaural": True,
            "preserveSilence": True,
            "preserveTransients": True,
            "spatial": {"enabled": False, "azimuth": 0, "distance": 1.0},
        },
    },
    {
        "id": "satisfying",
        "name": "解压型（Satisfying ASMR）",
        "shortName": "解压型",
        "tag": "质感纹理",
        "summary": "适合切割、史莱姆、酥脆揉捏等解压素材，温和凸显高频纹理微细节",
        "highlights": [
            "降噪 2 dB + 高通 35 Hz，保留低频厚重质感",
            "温和微细节增强，纹理清晰不刺耳",
            "压缩 1.4:1 · 真峰值 -2 dBTP · 目标 -21 LUFS",
        ],
        "config": {
            "enabled": True,
            "preset": "satisfying",
            "denoiseDb": 2,
            "highpassHz": 35,
            "compressionRatio": 1.4,
            "truePeakDb": -2,
            "targetLufs": -21,
            "crossfadeMs": 60,
            "protectBinaural": True,
            "preserveSilence": True,
            "preserveTransients": True,
            "spatial": {"enabled": False, "azimuth": 0, "distance": 1.0},
        },
    },
    {
        "id": "brushing",
        "name": "摩擦型（Brushing ASMR）",
        "shortName": "摩擦型",
        "tag": "连续细噪",
        "summary": "严格禁用强噪声门以保护细腻刷擦声，高通 55 Hz 减少手持低频震动",
        "highlights": [
            "极轻降噪 1 dB，绝不使用强门限吞噬刷擦细节",
            "高通 55 Hz 滤除麦架震动与手持低频隆隆声",
            "极轻压缩 1.1:1 · 200 ms 长交叉淡化",
        ],
        "config": {
            "enabled": True,
            "preset": "brushing",
            "denoiseDb": 1,
            "highpassHz": 55,
            "compressionRatio": 1.1,
            "truePeakDb": -3,
            "targetLufs": -24,
            "crossfadeMs": 200,
            "protectBinaural": True,
            "preserveSilence": True,
            "preserveTransients": True,
            "spatial": {"enabled": False, "azimuth": 0, "distance": 1.0},
        },
    },
    {
        "id": "sleep",
        "name": "助眠型（Sleep ASMR）",
        "shortName": "助眠型",
        "tag": "舒缓低响度",
        "summary": "低响度舒缓平稳，强真峰值护栏防突发高音量惊醒，400 ms 平滑过渡",
        "highlights": [
            "降噪 4 dB + 高通 40 Hz，背景宁静放松",
            "严格真峰值 -4 dBTP + -26 LUFS 低响度防惊醒",
            "压缩 1.5:1 平滑突刺 · 400 ms 长交叉淡化",
        ],
        "config": {
            "enabled": True,
            "preset": "sleep",
            "denoiseDb": 4,
            "highpassHz": 40,
            "compressionRatio": 1.5,
            "truePeakDb": -4,
            "targetLufs": -26,
            "crossfadeMs": 400,
            "protectBinaural": True,
            "preserveSilence": True,
            "preserveTransients": True,
            "spatial": {"enabled": False, "azimuth": 0, "distance": 1.0},
        },
    },
    {
        "id": "binaural",
        "name": "双耳型（3D Binaural ASMR）",
        "shortName": "双耳 3D",
        "tag": "空间相位保护",
        "summary": "严格立体声联动保护原始双耳相位，支持单声源按需空间定位（真实双耳录音默认关闭重复空间化）",
        "highlights": [
            "立体声严格联动降噪与动态，零双耳相位漂移",
            "降噪 2 dB + 高通 35 Hz + 1.1:1 极轻压缩",
            "可选方位角/距离空间定位（已有双耳录音默认关闭重复空间化）",
        ],
        "config": {
            "enabled": True,
            "preset": "binaural",
            "denoiseDb": 2,
            "highpassHz": 35,
            "compressionRatio": 1.1,
            "truePeakDb": -3,
            "targetLufs": -23,
            "crossfadeMs": 150,
            "protectBinaural": True,
            "preserveSilence": True,
            "preserveTransients": True,
            "spatial": {"enabled": False, "azimuth": 0, "distance": 1.0},
        },
    },
]

PRESET_MAP: dict[str, dict[str, Any]] = {p["id"]: p for p in ASMR_PRESETS}


def default_asmr_config(preset_id: str = "whisper") -> dict[str, Any]:
    base = PRESET_MAP.get(preset_id, PRESET_MAP["whisper"])["config"]
    return copy.deepcopy(base)


def validate_asmr_config(value: Any) -> dict[str, Any] | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError("ASMR 配置必须是 JSON 对象或 null")
    allowed = {
        "enabled",
        "preset",
        "denoiseDb",
        "highpassHz",
        "compressionRatio",
        "truePeakDb",
        "targetLufs",
        "crossfadeMs",
        "protectBinaural",
        "preserveSilence",
        "preserveTransients",
        "spatial",
    }
    extra = set(value.keys()) - allowed
    if extra:
        raise ValueError(f"ASMR 配置包含未知字段: {', '.join(sorted(extra))}")
    preset = value.get("preset", "whisper")
    if not isinstance(preset, str) or preset not in (*PRESET_MAP.keys(), "custom"):
        raise ValueError("ASMR 预设名称无效")
    base = default_asmr_config(preset if preset in PRESET_MAP else "whisper")
    merged = {**base, **value, "preset": preset}

    for key in ("enabled", "protectBinaural", "preserveSilence", "preserveTransients"):
        if type(merged[key]) is not bool:
            raise ValueError(f"ASMR 开关 {key} 必须是布尔值")

    merged["denoiseDb"] = round(float(bounded(merged["denoiseDb"], 0, 12)), 2)
    merged["highpassHz"] = round(float(bounded(merged["highpassHz"], 20, 120)), 2)
    merged["compressionRatio"] = round(
        float(bounded(merged["compressionRatio"], 1.0, 3.0)), 2
    )
    merged["truePeakDb"] = round(float(bounded(merged["truePeakDb"], -8, -1)), 2)
    merged["targetLufs"] = round(float(bounded(merged["targetLufs"], -32, -14)), 2)
    merged["crossfadeMs"] = int(round(float(bounded(merged["crossfadeMs"], 0, 1000))))

    spatial_raw = merged.get("spatial")
    if spatial_raw is None:
        merged["spatial"] = {"enabled": False, "azimuth": 0.0, "distance": 1.0}
    else:
        if not isinstance(spatial_raw, dict):
            raise ValueError("ASMR 空间参数必须是对象")
        if set(spatial_raw.keys()) - {"enabled", "azimuth", "distance"}:
            raise ValueError("ASMR 空间参数包含未知字段")
        sp_enabled = spatial_raw.get("enabled", False)
        if type(sp_enabled) is not bool:
            raise ValueError("ASMR spatial.enabled 必须是布尔值")
        azimuth = round(float(bounded(spatial_raw.get("azimuth", 0), -90, 90)), 1)
        distance = round(float(bounded(spatial_raw.get("distance", 1.0), 0.5, 3.0)), 2)
        merged["spatial"] = {
            "enabled": sp_enabled,
            "azimuth": azimuth,
            "distance": distance,
        }
    return merged


def validate_asmr_tags(value: Any) -> list[dict[str, Any]] | None:
    if value is None:
        return None
    if not isinstance(value, list) or len(value) > 500:
        raise ValueError("asmrTags 必须是数组且不超过 500 条")
    out: list[dict[str, Any]] = []
    for idx, row in enumerate(value):
        if not isinstance(row, dict):
            raise ValueError("asmrTags 条目必须是对象")
        cat = row.get("category")
        if cat not in ASMR_MARKER_CATEGORIES:
            raise ValueError(f"未知的 ASMR 触发音类别: {cat}")
        start_s = float(bounded(row.get("start"), 0, 86400 * 30))
        end_s = float(bounded(row.get("end"), 0, 86400 * 30))
        if end_s <= start_s:
            raise ValueError("ASMR 标记结束时间须大于开始时间")
        conf = float(bounded(row.get("confidence", 0.5), 0.0, 1.0))
        label = str(row.get("label") or MARKER_LABELS[cat]).strip()[:80]
        note = str(row.get("note") or "").strip()[:200]
        tag_id = str(row.get("id") or f"tag_{idx + 1}").strip()[:64]
        needs_review = bool(row.get("needsReview", conf < 0.72))
        entry: dict[str, Any] = {
            "id": tag_id,
            "category": cat,
            "start": round(start_s, 3),
            "end": round(end_s, 3),
            "confidence": round(conf, 2),
            "needsReview": needs_review,
            "label": label,
            "note": note,
        }
        if "timelineStart" in row and row["timelineStart"] is not None:
            entry["timelineStart"] = round(
                float(bounded(row["timelineStart"], 0, 86400 * 30)), 3
            )
        if "timelineEnd" in row and row["timelineEnd"] is not None:
            entry["timelineEnd"] = round(
                float(bounded(row["timelineEnd"], 0, 86400 * 30)), 3
            )
        out.append(entry)
    return out


# ---------------------------------------------------------------------------
# Pure-NumPy + Pedalboard DSP Primitives
# ---------------------------------------------------------------------------


def _db(x: float, floor: float = -120.0) -> float:
    if not math.isfinite(x) or x <= 0.0:
        return floor
    return max(floor, 20.0 * math.log10(x))


def _lin(db: float) -> float:
    return float(10.0 ** (db / 20.0))


def _decode_span_stereo(path: Path, source_in: int, source_out: int) -> np.ndarray:
    """Decode [source_in, source_out) at 48 kHz float32 stereo matching render.segment sample clock."""
    count = max(0, int(source_out) - int(source_in))
    if count <= 0:
        return np.zeros((0, 2), dtype=np.float32)
    seek = max(0, (source_in - RATE // 8) // RATE)
    skip = source_in - seek * RATE
    filt = f"aresample={RATE},atrim=start_sample={skip}:end_sample={skip + count},asetpts=PTS-STARTPTS"
    data = run(
        FF
        + [
            "-ss",
            str(seek),
            "-i",
            path,
            "-map",
            "0:a:0",
            "-af",
            filt,
            "-ar",
            str(RATE),
            "-ac",
            "2",
            "-f",
            "f32le",
            "pipe:1",
        ]
    )
    arr = np.frombuffer(data, dtype="<f4").reshape(-1, 2)[:count].copy()
    if len(arr) < count:
        arr = np.pad(arr, ((0, count - len(arr)), (0, 0)))
    return arr


def _probe_audio_stream(path: Path) -> dict[str, Any]:
    raw = run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=sample_rate,channels,codec_name,bit_rate",
            "-of",
            "json",
            path,
        ]
    )
    info = json.loads(raw.decode("utf-8", "replace"))
    stream = (info.get("streams") or [{}])[0]
    return {
        "sampleRate": int(stream.get("sample_rate") or RATE),
        "channels": int(stream.get("channels") or 2),
        "codec": str(stream.get("codec_name") or ""),
    }


def _zero_phase_highpass(stereo: np.ndarray, sr: int, cutoff_hz: float) -> np.ndarray:
    """Zero-phase 4th-order Butterworth-magnitude HPF applied identically to both channels.

    Preserves exact binaural inter-channel phase difference (zero IPD distortion).
    """
    if cutoff_hz <= 20.0 or len(stereo) < 64:
        return stereo
    n = len(stereo)
    pad = min(n - 1, max(1024, int(sr * 0.1)))
    padded = np.pad(stereo.astype(np.float64), ((pad, pad), (0, 0)), mode="reflect")
    m = len(padded)
    n_fft = 1 << (m - 1).bit_length()
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
    # 4th-order Butterworth magnitude squared -> zero-phase magnitude response
    ratio = np.divide(cutoff_hz, np.maximum(freqs, 1e-6))
    mag = 1.0 / np.sqrt(1.0 + np.power(ratio, 8.0))
    mag[0] = 0.0
    out = np.empty_like(padded)
    for ch in range(2):
        spec = np.fft.rfft(padded[:, ch], n=n_fft)
        spec *= mag
        out[:, ch] = np.fft.irfft(spec, n=n_fft)[:m]
    return out[pad : pad + n].astype(np.float32)


def _zero_phase_eq_curve(stereo: np.ndarray, sr: int, gain_curve_fn) -> np.ndarray:
    """Apply a smooth zero-phase frequency-domain EQ gain curve identically to both channels."""
    n = len(stereo)
    if n < 64:
        return stereo
    pad = min(n - 1, 1024)
    padded = np.pad(stereo.astype(np.float64), ((pad, pad), (0, 0)), mode="reflect")
    m = len(padded)
    n_fft = 1 << (m - 1).bit_length()
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
    mag = gain_curve_fn(freqs)
    out = np.empty_like(padded)
    for ch in range(2):
        spec = np.fft.rfft(padded[:, ch], n=n_fft)
        spec *= mag
        out[:, ch] = np.fft.irfft(spec, n=n_fft)[:m]
    return out[pad : pad + n].astype(np.float32)


def _stft_stereo(stereo: np.ndarray, n_fft: int = 2048, hop: int = 512):
    """Compute stereo STFT returning (frames_L, frames_R, window, orig_len, pad_left)."""
    n = len(stereo)
    pad_left = n_fft // 2
    pad_right = n_fft
    x = np.pad(stereo.astype(np.float64), ((pad_left, pad_right), (0, 0)), mode="reflect")
    num_frames = 1 + max(0, (len(x) - n_fft) // hop)
    win = np.hanning(n_fft)
    idx = np.arange(n_fft)[None, :] + (np.arange(num_frames) * hop)[:, None]
    fl = np.fft.rfft(x[idx, 0] * win[None, :], axis=1)
    fr = np.fft.rfft(x[idx, 1] * win[None, :], axis=1)
    return fl, fr, win, n, pad_left, len(x), hop


def _istft_stereo(
    fl: np.ndarray,
    fr: np.ndarray,
    win: np.ndarray,
    orig_len: int,
    pad_left: int,
    padded_len: int,
    hop: int,
) -> np.ndarray:
    n_fft = len(win)
    num_frames = fl.shape[0]
    xl = np.fft.irfft(fl, n=n_fft, axis=1) * win[None, :]
    xr = np.fft.irfft(fr, n=n_fft, axis=1) * win[None, :]
    out = np.zeros((padded_len, 2), dtype=np.float64)
    norm = np.zeros(padded_len, dtype=np.float64)
    win_sq = win * win
    for i in range(num_frames):
        s = i * hop
        out[s : s + n_fft, 0] += xl[i]
        out[s : s + n_fft, 1] += xr[i]
        norm[s : s + n_fft] += win_sq
    norm = np.maximum(norm, 1e-8)
    out /= norm[:, None]
    return out[pad_left : pad_left + orig_len].astype(np.float32)


def _asmr_spectral_denoise_and_tone(
    stereo: np.ndarray,
    sr: int,
    denoise_db: float,
    preserve_transients: bool,
    preset: str,
) -> np.ndarray:
    """Gentle stereo-linked spectral denoise with bounded floor + optional whisper de-ess."""
    if len(stereo) < 1024:
        return stereo
    do_denoise = denoise_db > 0.05
    do_deess = preset == "whisper"
    if not do_denoise and not do_deess:
        return stereo

    n_fft = 2048
    hop = 512
    fl, fr, win, orig_len, pad_left, padded_len, hop = _stft_stereo(stereo, n_fft, hop)
    power = 0.5 * (np.abs(fl) ** 2 + np.abs(fr) ** 2) + 1e-18
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)

    gain_mask = np.ones_like(power)

    if do_denoise:
        # Estimate stationary floor conservatively using lower 18th percentile of non-zero frames
        frame_energy = power.mean(axis=1)
        nonzero = frame_energy > 1e-13
        if np.any(nonzero):
            active_power = power[nonzero]
            noise_psd = np.percentile(active_power, 18, axis=0)
            # Soft Wiener gain bounded by min_gain = 10^(-denoise_db/20)
            min_gain = _lin(-denoise_db)
            snr_post = power / np.maximum(noise_psd[None, :] * 1.35, 1e-18)
            wiener = np.clip((snr_post - 0.85) / np.maximum(snr_post, 1e-6), 0.0, 1.0)
            # Map [0, 1] -> [min_gain, 1.0] gently so noise is never hard-gated
            g = min_gain + (1.0 - min_gain) * np.power(wiener, 0.75)

            # Temporal smoothing (prevent musical noise / wateriness)
            if g.shape[0] > 2:
                g_smooth = g.copy()
                for t in range(1, g.shape[0]):
                    g_smooth[t] = 0.55 * g_smooth[t - 1] + 0.45 * g[t]
                g = g_smooth

            # Transient protection: keep onset attacks intact
            if preserve_transients and power.shape[0] > 2:
                mag = np.sqrt(power)
                flux = np.maximum(0.0, np.diff(mag, axis=0, prepend=mag[:1])).mean(axis=1)
                med_flux = float(np.median(flux)) + 1e-12
                transient_weight = np.clip((flux / med_flux - 1.8) / 3.5, 0.0, 1.0)
                g = g + (1.0 - g) * transient_weight[:, None]

            gain_mask *= g

    if do_deess:
        # Gentle dynamic sibilance softening (5.5 kHz - 9.5 kHz) when high band spikes over vocal body
        body_bins = (freqs >= 300) & (freqs <= 3200)
        sib_bins = (freqs >= 5200) & (freqs <= 9800)
        body_e = power[:, body_bins].mean(axis=1) + 1e-14
        sib_e = power[:, sib_bins].mean(axis=1) + 1e-14
        ratio = sib_e / body_e
        excess = np.clip((ratio - 0.55) / 1.5, 0.0, 1.0)
        # Max ~3.5 dB soft attenuation in sibilance band
        sib_atten = 1.0 - 0.33 * excess
        band_shape = np.exp(-0.5 * ((freqs - 7200.0) / 1800.0) ** 2)
        deess_mask = 1.0 - (1.0 - sib_atten[:, None]) * band_shape[None, :]
        gain_mask *= deess_mask

    # Apply the EXACT same real-valued gain mask to L and R (100% phase & stereo-image preserving)
    fl_out = fl * gain_mask
    fr_out = fr * gain_mask
    return _istft_stereo(fl_out, fr_out, win, orig_len, pad_left, padded_len, hop)


def _apply_spatial_binaural(
    stereo: np.ndarray, sr: int, azimuth_deg: float, distance_m: float
) -> np.ndarray:
    """Gentle optional spatial positioning (ITD + ILD + distance air damping) for non-binaural sources."""
    if len(stereo) < 16:
        return stereo
    # Collapse to centered source feed only when explicitly applying synthetic spatial positioning
    # (never called when protectBinaural=True!)
    mono = 0.5 * (stereo[:, 0].astype(np.float64) + stereo[:, 1].astype(np.float64))
    theta = math.radians(max(-90.0, min(90.0, azimuth_deg)))
    # Woodworth ITD model (head radius ~8.75cm, c=343 m/s) -> max ~0.65 ms
    itd_sec = (0.0875 / 343.0) * (math.sin(abs(theta)) + abs(theta))
    delay_samples = itd_sec * sr

    # Fractional delay via linear interpolation
    idx = np.arange(len(mono), dtype=np.float64)
    delayed_idx = np.clip(idx - delay_samples, 0.0, len(mono) - 1.0)
    i0 = np.floor(delayed_idx).astype(np.int64)
    frac = delayed_idx - i0
    i1 = np.minimum(i0 + 1, len(mono) - 1)
    delayed = mono[i0] * (1.0 - frac) + mono[i1] * frac

    # Gentle ILD + far-ear subtle head-shadow low-pass
    sin_t = abs(math.sin(theta))
    near_gain = 1.0 + 0.14 * sin_t
    far_gain = _lin(-6.5 * sin_t)
    # Apply subtle head-shadow damping to far ear
    if sin_t > 0.05 and len(mono) >= 64:
        n_fft = 1 << (len(mono) - 1).bit_length()
        freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
        shadow_fc = 14000.0 - 9500.0 * sin_t
        shadow = 1.0 / np.sqrt(1.0 + (freqs / max(2500.0, shadow_fc)) ** 2)
        delayed = np.fft.irfft(np.fft.rfft(delayed, n=n_fft) * shadow, n=n_fft)[: len(mono)]

    if theta >= 0:  # Right side: right ear near, left ear delayed/shadowed
        left = delayed * far_gain
        right = mono * near_gain
    else:  # Left side
        left = mono * near_gain
        right = delayed * far_gain

    out = np.column_stack((left, right)).astype(np.float32)

    # Distance attenuation (reference 1.0m, gentle rolloff for ASMR closeness) + air damping
    dist = max(0.5, min(3.0, distance_m))
    dist_gain = 1.0 / (0.65 + 0.35 * dist)
    out *= np.float32(dist_gain)
    if dist > 1.05:
        air_fc = max(5500.0, 18000.0 / (dist ** 0.85))
        out = _zero_phase_eq_curve(
            out,
            sr,
            lambda f: 1.0 / np.sqrt(1.0 + (f / air_fc) ** 2),
        )
    return out


def _estimate_true_peak_db(stereo: np.ndarray) -> float:
    """4x oversampled True Peak estimate in dBTP using FFT zero-padding in chunks."""
    if len(stereo) == 0:
        return -120.0
    sample_peak = float(np.max(np.abs(stereo)))
    if sample_peak <= 1e-7:
        return -120.0
    chunk = 16384
    tp = sample_peak
    for start in range(0, len(stereo), chunk):
        seg = stereo[start : start + chunk]
        m = len(seg)
        if m < 16:
            continue
        n_fft = 1 << (m - 1).bit_length()
        up_fft = n_fft * 4
        for ch in range(2):
            spec = np.fft.rfft(seg[:, ch].astype(np.float64), n=n_fft)
            up_spec = np.zeros(up_fft // 2 + 1, dtype=np.complex128)
            up_spec[: len(spec)] = spec
            up = np.fft.irfft(up_spec, n=up_fft) * 4.0
            tp = max(tp, float(np.max(np.abs(up[: m * 4]))))
    return _db(tp)


def _estimate_lufs(stereo: np.ndarray, sr: int = RATE) -> float:
    """ITU-R BS.1770-4 K-weighted integrated loudness estimate in pure NumPy."""
    if len(stereo) < 64:
        return -70.0
    # Approximate BS.1770 K-weighting magnitude curve in frequency domain:
    # Stage 1: +4 dB high-shelf above ~1681 Hz; Stage 2: 2nd-order HPF at ~38 Hz
    n = len(stereo)
    n_fft = 1 << (n - 1).bit_length()
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
    # RLB high-pass (~38 Hz)
    h_hp = 1.0 / np.sqrt(1.0 + (38.135 / np.maximum(freqs, 1e-3)) ** 4)
    # High-shelf (+4 dB transitioning around 1681 Hz)
    shelf_ratio = (freqs / 1681.97) ** 2
    h_shelf = np.sqrt((1.0 + (_lin(4.0) ** 2) * shelf_ratio) / (1.0 + shelf_ratio))
    k_mag = h_hp * h_shelf
    k_mag[0] = 0.0

    kw = np.empty((n, 2), dtype=np.float64)
    for ch in range(2):
        kw[:, ch] = np.fft.irfft(
            np.fft.rfft(stereo[:, ch].astype(np.float64), n=n_fft) * k_mag, n=n_fft
        )[:n]

    # 400 ms overlapping blocks (75% overlap -> 100 ms hop) per BS.1770
    win = max(1, int(round(0.4 * sr)))
    hop = max(1, int(round(0.1 * sr)))
    if n < win:
        ms = float(np.mean(kw[:, 0] ** 2 + kw[:, 1] ** 2))
        return max(-70.0, -0.691 + 10.0 * math.log10(max(ms, 1e-12)))

    energies = []
    for s in range(0, n - win + 1, hop):
        blk = kw[s : s + win]
        energies.append(float(np.mean(blk[:, 0] ** 2 + blk[:, 1] ** 2)))
    z = np.array(energies, dtype=np.float64)
    block_lufs = -0.691 + 10.0 * np.log10(np.maximum(z, 1e-12))

    # Absolute gate at -70 LUFS
    above_abs = z[block_lufs > -70.0]
    if len(above_abs) == 0:
        return -70.0
    ungated = -0.691 + 10.0 * math.log10(max(float(np.mean(above_abs)), 1e-12))
    # Relative gate at -10 LU below ungated
    rel_mask = block_lufs > max(-70.0, ungated - 10.0)
    gated = z[rel_mask]
    if len(gated) == 0:
        return round(ungated, 2)
    lufs = -0.691 + 10.0 * math.log10(max(float(np.mean(gated)), 1e-12))
    return round(max(-70.0, lufs), 2)


def _soft_true_peak_guard(stereo: np.ndarray, ceiling_db: float) -> np.ndarray:
    """Guarantee both sample peak and 4x oversampled true peak stay <= ceiling_db smoothly."""
    if len(stereo) == 0:
        return stereo
    # First run Pedalboard lookahead Limiter (stereo-linked) slightly below ceiling
    lim = Limiter(threshold_db=float(ceiling_db - 0.35), release_ms=110.0)
    out = lim(np.ascontiguousarray(stereo.T, dtype=np.float32), RATE).T.copy()

    # Check actual 4x oversampled true peak; apply smooth stereo-linked soft saturation if inter-sample peaks exceed
    target_lin = _lin(ceiling_db - 0.12)
    tp_db = _estimate_true_peak_db(out)
    if tp_db > ceiling_db - 0.05:
        # Smooth stereo-linked tanh limiter knee above 0.85 * target_lin
        peak_env = np.max(np.abs(out), axis=1)
        knee = target_lin * 0.82
        over = peak_env > knee
        if np.any(over):
            # Map [knee, inf) -> [knee, target_lin) smoothly via tanh
            span = max(target_lin - knee, 1e-6)
            excess = (peak_env[over] - knee) / span
            shaped = knee + span * np.tanh(excess)
            scale = shaped / np.maximum(peak_env[over], 1e-9)
            out[over] *= scale[:, None].astype(np.float32)
        # Re-check 4x TP and apply tiny global trim if inter-sample overshoot still remains
        tp_db_after = _estimate_true_peak_db(out)
        if tp_db_after > ceiling_db - 0.05:
            trim = _lin((ceiling_db - 0.12) - tp_db_after)
            out *= np.float32(trim)
    return np.clip(out, -1.0, 1.0).astype(np.float32)


def process_asmr_stereo(stereo: np.ndarray, sr: int, cfg: dict[str, Any]) -> np.ndarray:
    """Full non-destructive ASMR DSP pipeline on 48 kHz float32 stereo audio."""
    if len(stereo) == 0 or not cfg or not cfg.get("enabled"):
        return stereo
    out = np.ascontiguousarray(stereo, dtype=np.float32).copy()
    preset = str(cfg.get("preset", "whisper"))
    hp_hz = float(cfg.get("highpassHz", 45))
    denoise_db = float(cfg.get("denoiseDb", 3))
    comp_ratio = float(cfg.get("compressionRatio", 1.3))
    true_peak_db = float(cfg.get("truePeakDb", -3))
    target_lufs = float(cfg.get("targetLufs", -23))
    protect_binaural = bool(cfg.get("protectBinaural", True))
    preserve_silence = bool(cfg.get("preserveSilence", True))
    preserve_transients = bool(cfg.get("preserveTransients", True))
    spatial = cfg.get("spatial") or {}

    # 1. Zero-phase stereo-linked high-pass filter (preserves binaural IPD)
    if hp_hz > 20.0:
        out = _zero_phase_highpass(out, sr, hp_hz)

    # 2. Gentle stereo-linked spectral denoise (+ whisper sibilance softening)
    out = _asmr_spectral_denoise_and_tone(
        out, sr, denoise_db, preserve_transients, preset
    )

    # 3. Preset-specific subtle tonal polish (zero-phase, stereo-linked)
    if preset == "satisfying":
        # +1.2 dB gentle presence shimmer around 3.5-8.5 kHz for crisp texture
        out = _zero_phase_eq_curve(
            out,
            sr,
            lambda f: 1.0 + (_lin(1.2) - 1.0) * np.exp(-0.5 * ((f - 5500.0) / 2200.0) ** 2),
        )

    # 4. Gentle stereo-linked dynamics control with transient protection
    if comp_ratio > 1.01:
        threshold_db = -28.0 if preset == "sleep" else (-24.0 if preset == "tapping" else -26.0)
        attack_ms = 35.0 if preserve_transients else 12.0
        release_ms = 280.0 if preset == "sleep" else 180.0
        comp = Compressor(
            threshold_db=threshold_db,
            ratio=comp_ratio,
            attack_ms=attack_ms,
            release_ms=release_ms,
        )
        out = comp(np.ascontiguousarray(out.T, dtype=np.float32), sr).T.copy()

    # 5. Optional spatial positioning — NEVER double-applied when protectBinaural is True
    if spatial.get("enabled") and not protect_binaural:
        out = _apply_spatial_binaural(
            out,
            sr,
            float(spatial.get("azimuth", 0.0)),
            float(spatial.get("distance", 1.0)),
        )

    # 6. Gentle loudness calibration with noise-floor guard (preserve natural silence)
    cur_lufs = _estimate_lufs(out, sr)
    if cur_lufs > -65.0:
        delta_db = target_lufs - cur_lufs
        max_up_db = 9.0
        if preserve_silence and len(out) >= 2400:
            # Estimate noise floor so upward gain never pulls quiet room tone above -44 dBFS
            frame_n = 2400
            trimmed = out[: (len(out) // frame_n) * frame_n].reshape(-1, frame_n, 2)
            frm_rms = np.sqrt(np.mean(trimmed ** 2, axis=(1, 2)) + 1e-12)
            floor_db = _db(float(np.percentile(frm_rms, 12)))
            headroom_for_floor = max(0.0, -44.0 - floor_db)
            max_up_db = min(max_up_db, headroom_for_floor)
        makeup_db = max(-24.0, min(max_up_db, delta_db))
        if abs(makeup_db) > 0.15:
            out = Gain(gain_db=float(makeup_db))(
                np.ascontiguousarray(out.T, dtype=np.float32), sr
            ).T.copy()

    # 7. Sleep-mode extra sudden-spike smoother + True Peak Safety Limiter
    if preset == "sleep":
        # Secondary gentle fast-attack peak tamer to prevent startling sleepers
        tamer = Compressor(
            threshold_db=float(true_peak_db - 6.0),
            ratio=2.2,
            attack_ms=4.0,
            release_ms=220.0,
        )
        out = tamer(np.ascontiguousarray(out.T, dtype=np.float32), sr).T.copy()

    out = _soft_true_peak_guard(out, true_peak_db)
    return out


def _write_wav_24(path: Path, stereo: np.ndarray, sr: int = RATE) -> None:
    clipped = np.clip(stereo, -1.0, 1.0)
    pcm = (clipped * 8388607.0).round().astype("<i4").view(np.uint8).reshape(-1, 4)
    with wave.open(str(path), "wb") as wf:
        wf.setparams((2, 3, sr, 0, "NONE", "not compressed"))
        wf.writeframes(pcm[:, :3].tobytes())


def processed_asmr_file(doc: dict[str, Any], c: dict[str, Any], src_path: Path) -> tuple[Path, int]:
    """Return cached 24-bit 48 kHz stereo WAV for the clip's ASMR-processed span and its span start offset."""
    cfg = c.get("asmr")
    span = c.get("envelope") or (c["sourceIn"], c["sourceOut"])
    span_start, span_end = int(span[0]), int(span[1])
    cfg_canon = json.dumps(cfg, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(
        f"{c['asset']}|{int(c['denoise'])}|{span_start}|{span_end}|{cfg_canon}|v1".encode()
    ).hexdigest()[:20]
    out = ROOT / "cache" / f"{c['asset']}-asmr-{digest}.wav"
    with cache_lock(str(out)):
        if not out.exists():
            raw_stereo = _decode_span_stereo(src_path, span_start, span_end)
            rendered = process_asmr_stereo(raw_stereo, RATE, cfg)
            tmp = out.with_suffix(".partial.wav")
            _write_wav_24(tmp, rendered, RATE)
            tmp.replace(out)
    return out, span_start


# ---------------------------------------------------------------------------
# ASMR Intelligent Analysis, Trigger Segmentation & Quality Check
# ---------------------------------------------------------------------------


def _merge_intervals(
    mask: np.ndarray,
    times: np.ndarray,
    hop_s: float,
    max_gap_s: float,
    min_dur_s: float,
) -> list[tuple[int, int, float, float]]:
    """Merge True frames into contiguous intervals (frame_start, frame_end, start_s, end_s)."""
    idx = np.flatnonzero(mask)
    if len(idx) == 0:
        return []
    max_gap_frames = max(1, int(round(max_gap_s / hop_s)))
    groups: list[list[int]] = [[int(idx[0]), int(idx[0])]]
    for k in idx[1:]:
        ki = int(k)
        if ki - groups[-1][1] <= max_gap_frames:
            groups[-1][1] = ki
        else:
            groups.append([ki, ki])
    out = []
    for a, b in groups:
        t0 = float(times[a])
        t1 = float(times[b]) + hop_s
        if t1 - t0 >= min_dur_s:
            out.append((a, b, t0, t1))
    return out


def analyze_asmr_clip(
    doc: dict[str, Any], clip_id: str, mode: str = "raw"
) -> dict[str, Any]:
    """Perform real signal-level ASMR analysis, trigger detection, and quality checks on a clip."""
    c = item(doc["clips"], clip_id)
    src_path = (docpath(doc["id"]).parent / doc["assets"][c["asset"]]["path"]).resolve()
    stream_info = _probe_audio_stream(src_path)

    if mode == "processed" and c.get("asmr") and c["asmr"].get("enabled"):
        # Use same pipeline as render.py (respecting legacy denoise if also enabled)
        base_path = src_path
        if c.get("denoise"):
            from .render import processed as legacy_processed
            base_path = legacy_processed(doc, c)
        cached_wav, span_start = processed_asmr_file(doc, c, base_path)
        local_in = max(0, int(c["sourceIn"]) - span_start)
        local_out = local_in + (int(c["sourceOut"]) - int(c["sourceIn"]))
        stereo = _decode_span_stereo(cached_wav, local_in, local_out)
    else:
        stereo = _decode_span_stereo(src_path, int(c["sourceIn"]), int(c["sourceOut"]))

    n = len(stereo)
    dur_s = n / RATE
    if n < 512:
        raise ValueError("片段过短，无法进行 ASMR 信号分析")

    # 1. Basic acoustic & stereo metrics
    mono = 0.5 * (stereo[:, 0].astype(np.float64) + stereo[:, 1].astype(np.float64))
    rms_l = float(np.sqrt(np.mean(stereo[:, 0].astype(np.float64) ** 2) + 1e-12))
    rms_r = float(np.sqrt(np.mean(stereo[:, 1].astype(np.float64) ** 2) + 1e-12))
    rms_all = float(np.sqrt(np.mean(stereo.astype(np.float64) ** 2) + 1e-12))
    rms_db = round(_db(rms_all), 2)
    lufs = _estimate_lufs(stereo, RATE)
    tp_db = round(_estimate_true_peak_db(stereo), 2)

    # Stereo correlation & L/R balance
    l_centered = stereo[:, 0].astype(np.float64) - np.mean(stereo[:, 0])
    r_centered = stereo[:, 1].astype(np.float64) - np.mean(stereo[:, 1])
    denom = math.sqrt(float(np.sum(l_centered ** 2) * np.sum(r_centered ** 2))) + 1e-12
    stereo_corr = round(float(np.clip(np.sum(l_centered * r_centered) / denom, -1.0, 1.0)), 3)
    channel_balance_db = round(_db(rms_l) - _db(rms_r), 2)

    # Frame-level feature extraction (50 ms window, 25 ms hop -> 2400 / 1200 samples)
    # Full-band signal is used for true peaks, anomalies (incl. low-freq mic bumps), and overall metrics.
    # Audible-band (>=80 Hz) signal is used for trigger classification so sub-bass AC hum/rumble never masks soft whispers or brushing.
    stereo_aud = _zero_phase_highpass(stereo, RATE, 80.0)
    win_n = 2400
    hop_n = 1200
    hop_s = hop_n / RATE
    n_fft = 4096
    win = np.hanning(win_n)
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / RATE)

    num_frames = max(1, 1 + max(0, (n - win_n) // hop_n))
    times = np.arange(num_frames) * hop_s
    frm_rms_db = np.empty(num_frames, dtype=np.float64)
    frm_aud_rms_db = np.empty(num_frames, dtype=np.float64)
    frm_peak_db = np.empty(num_frames, dtype=np.float64)
    frm_crest_db = np.empty(num_frames, dtype=np.float64)
    frm_aud_crest_db = np.empty(num_frames, dtype=np.float64)
    frm_centroid = np.empty(num_frames, dtype=np.float64)
    frm_flatness = np.empty(num_frames, dtype=np.float64)
    frm_zcr = np.empty(num_frames, dtype=np.float64)
    frm_flux = np.zeros(num_frames, dtype=np.float64)
    frm_low_ratio = np.empty(num_frames, dtype=np.float64)
    frm_mid_ratio = np.empty(num_frames, dtype=np.float64)
    frm_high_ratio = np.empty(num_frames, dtype=np.float64)
    frm_lr_diff = np.empty(num_frames, dtype=np.float64)
    frm_mags = np.empty((num_frames, len(freqs)), dtype=np.float64)

    low_bins = (freqs >= 80.0) & (freqs < 280.0)
    rumble_bins = (freqs >= 12.0) & (freqs < 65.0)
    mid_bins = (freqs >= 280.0) & (freqs < 2500.0)
    high_bins = (freqs >= 2500.0) & (freqs < 14000.0)
    aud_bins = (freqs >= 100.0) & (freqs <= 14000.0)

    prev_mag = None
    rumble_acc = 0.0
    total_spec_acc = 1e-12
    for i in range(num_frames):
        s = i * hop_n
        seg_st = stereo[s : s + win_n].astype(np.float64)
        seg_aud = stereo_aud[s : s + win_n].astype(np.float64)
        if len(seg_st) < win_n:
            seg_st = np.pad(seg_st, ((0, win_n - len(seg_st)), (0, 0)))
            seg_aud = np.pad(seg_aud, ((0, win_n - len(seg_aud)), (0, 0)))
        r_l = math.sqrt(float(np.mean(seg_st[:, 0] ** 2)) + 1e-12)
        r_r = math.sqrt(float(np.mean(seg_st[:, 1] ** 2)) + 1e-12)
        r_all = math.sqrt(0.5 * (r_l * r_l + r_r * r_r) + 1e-12)
        pk = float(np.max(np.abs(seg_st))) + 1e-12
        frm_rms_db[i] = _db(r_all)
        frm_peak_db[i] = _db(pk)
        frm_crest_db[i] = frm_peak_db[i] - frm_rms_db[i]
        frm_lr_diff[i] = abs(_db(r_l) - _db(r_r))

        r_aud = math.sqrt(float(np.mean(seg_aud ** 2)) + 1e-12)
        pk_aud = float(np.max(np.abs(seg_aud))) + 1e-12
        frm_aud_rms_db[i] = _db(r_aud)
        frm_aud_crest_db[i] = _db(pk_aud) - frm_aud_rms_db[i]

        # ZCR on audible-band max-energy channel
        ch_sig = seg_aud[:, 0] if float(np.mean(seg_aud[:, 0] ** 2)) >= float(np.mean(seg_aud[:, 1] ** 2)) else seg_aud[:, 1]
        frm_zcr[i] = float(np.mean(ch_sig[:-1] * ch_sig[1:] < 0))

        # Full-band spectrum for rumble measurement
        sp_raw_l = np.abs(np.fft.rfft(seg_st[:, 0] * win, n=n_fft))
        sp_raw_r = np.abs(np.fft.rfft(seg_st[:, 1] * win, n=n_fft))
        raw_psd = 0.5 * (sp_raw_l * sp_raw_l + sp_raw_r * sp_raw_r) + 1e-24
        rumble_acc += float(np.sum(raw_psd[rumble_bins]))
        total_spec_acc += float(np.sum(raw_psd))

        # Audible-band stereo magnitude spectrum for trigger classification
        sp_l = np.abs(np.fft.rfft(seg_aud[:, 0] * win, n=n_fft))
        sp_r = np.abs(np.fft.rfft(seg_aud[:, 1] * win, n=n_fft))
        mag = np.sqrt(0.5 * (sp_l * sp_l + sp_r * sp_r)) + 1e-12
        psd = mag * mag
        frm_mags[i] = mag

        tot = float(np.sum(psd[aud_bins])) + 1e-14
        frm_low_ratio[i] = float(np.sum(psd[low_bins])) / tot
        frm_mid_ratio[i] = float(np.sum(psd[mid_bins])) / tot
        frm_high_ratio[i] = float(np.sum(psd[high_bins])) / tot
        frm_centroid[i] = float(np.sum(freqs[aud_bins] * psd[aud_bins])) / tot

        aud = psd[aud_bins]
        geo = math.exp(float(np.mean(np.log(np.maximum(aud, 1e-18)))))
        arith = float(np.mean(aud)) + 1e-18
        frm_flatness[i] = min(1.0, geo / arith)

        if prev_mag is not None:
            norm_m = mag / (np.linalg.norm(mag) + 1e-12)
            norm_p = prev_mag / (np.linalg.norm(prev_mag) + 1e-12)
            frm_flux[i] = float(np.sum(np.maximum(0.0, norm_m - norm_p)))
        prev_mag = mag

    noise_floor_db = round(float(np.percentile(frm_rms_db, 12)), 2)
    aud_floor_db = float(np.percentile(frm_aud_rms_db, 12))
    p95_db = float(np.percentile(frm_rms_db, 95))
    dynamic_range_db = round(max(0.0, p95_db - noise_floor_db), 2)
    rumble_ratio_db = round(_db(math.sqrt(rumble_acc / total_spec_acc)), 2)

    # Short-term peak window (~0.4s) for sudden jump detection
    st_win = max(4, min(num_frames, int(round(0.4 / hop_s))))
    rolling_med = np.array(
        [
            float(
                np.median(
                    frm_rms_db[max(0, i - st_win * 2) : min(num_frames, i + st_win * 2 + 1)]
                )
            )
            for i in range(num_frames)
        ]
    )
    jump_db = frm_rms_db - rolling_med
    short_term_max_db = round(float(np.max(frm_rms_db)), 2)

    # 2. Trigger & Anomaly Segmentation
    src_offset_s = int(c["sourceIn"]) / RATE
    clip_start_s = int(c["start"]) / RATE

    def make_marker(
        mid: str,
        category: str,
        rel_start: float,
        rel_end: float,
        conf: float,
        note: str,
    ) -> dict[str, Any]:
        rel_start = max(0.0, min(dur_s, rel_start))
        rel_end = max(rel_start + 0.02, min(dur_s, rel_end))
        conf_c = round(float(np.clip(conf, 0.35, 0.98)), 2)
        return {
            "id": mid,
            "category": category,
            "start": round(src_offset_s + rel_start, 3),
            "end": round(src_offset_s + rel_end, 3),
            "timelineStart": round(clip_start_s + rel_start, 3),
            "timelineEnd": round(clip_start_s + rel_end, 3),
            "confidence": conf_c,
            "needsReview": conf_c < 0.72,
            "label": MARKER_LABELS[category],
            "note": note,
        }

    markers: list[dict[str, Any]] = []
    claimed = np.zeros(num_frames, dtype=bool)
    seq = 1

    # (A) Anomalies: sudden pop/click/bump/clipping spikes (full-band)
    anom_mask = (
        (frm_peak_db > -3.2)
        | ((jump_db > 11.5) & (frm_peak_db > -10.5))
        | ((frm_peak_db > -8.0) & (frm_peak_db - rolling_med > 20.0))
    )
    for a, b, t0, t1 in _merge_intervals(anom_mask, times, hop_s, max_gap_s=0.12, min_dur_s=0.025):
        seg_pk = float(np.max(frm_peak_db[a : b + 1]))
        seg_jump = float(np.max(jump_db[a : b + 1]))
        claimed[a : b + 1] = True
        conf = 0.76 + 0.20 * min(1.0, max(0.0, (seg_pk + 6.0) / 6.0) + max(0.0, (seg_jump - 10.0) / 14.0) * 0.5)
        note = f"突发尖峰/爆音（峰值 {seg_pk:.1f} dBFS，较周边突增 +{max(0.0, seg_jump):.1f} dB）"
        markers.append(make_marker(f"asmr_{seq}", "anomaly", t0, t1, conf, note))
        seq += 1

    # (B) Tapping: impulsive percussive onsets (sharp 1-hop attack jump >= 9.5 dB AND crisp peak jump, with rapid decay)
    # Runs before silence so quiet gaps between rhythmic taps never get bridged over by silence merging.
    active_thresh = max(aud_floor_db + 4.5, -54.0)
    prev_1 = np.concatenate(([frm_aud_rms_db[0]], frm_aud_rms_db[:-1]))
    next_min = np.array(
        [
            float(np.min(frm_aud_rms_db[i + 1 : min(num_frames, i + 5)]))
            if i + 1 < num_frames
            else frm_aud_rms_db[-1]
            for i in range(num_frames)
        ]
    )
    attack_1hop_db = frm_aud_rms_db - prev_1
    decay_drop_db = frm_aud_rms_db - next_min
    tap_mask = (
        (~claimed)
        & (frm_aud_rms_db > active_thresh + 3.0)
        & (
            ((attack_1hop_db >= 9.5) & (decay_drop_db >= 6.0))
            | ((attack_1hop_db >= 7.0) & (frm_aud_crest_db >= 13.8) & (decay_drop_db >= 6.0))
        )
    )
    for a, b, t0, t1 in _merge_intervals(tap_mask, times, hop_s, max_gap_s=0.45, min_dur_s=0.025):
        max_crest = float(np.max(frm_aud_crest_db[a : b + 1]))
        max_atk = float(np.max(attack_1hop_db[a : b + 1]))
        mean_cent = float(np.mean(frm_centroid[a : b + 1]))
        # Expand tapping phrase by 1 frame on the right to cover decay tail cleanly
        b_ext = min(num_frames - 1, b + 1)
        claimed[a : b_ext + 1] = True
        conf = 0.74 + 0.22 * min(1.0, max(0.0, (max_atk - 8.5) / 12.0) * 0.65 + max(0.0, (max_crest - 10.0) / 8.0) * 0.35)
        markers.append(
            make_marker(
                f"asmr_{seq}",
                "tapping",
                t0,
                float(times[b_ext]) + hop_s,
                conf,
                f"清脆敲击瞬态（起音突增 +{max(0.0, max_atk):.1f} dB，质心 {int(mean_cent)} Hz）",
            )
        )
        seq += 1

    # (C) Natural silence / quiet room floor (strictly contiguous silent frames, never bridging active triggers)
    silence_mask = (~claimed) & (frm_aud_rms_db <= active_thresh)
    for a, b, t0, t1 in _merge_intervals(silence_mask, times, hop_s, max_gap_s=hop_s, min_dur_s=0.30):
        claimed[a : b + 1] = True
        avg_lvl = float(np.mean(frm_aud_rms_db[a : b + 1]))
        conf = 0.84 if avg_lvl < -44.0 else 0.70
        markers.append(
            make_marker(
                f"asmr_{seq}",
                "silence",
                t0,
                t1,
                conf,
                f"自然留白/底噪段（可听底噪 {avg_lvl:.1f} dBFS，建议保留呼吸节奏）",
            )
        )
        seq += 1

    # (D) Brushing: sustained broadband / high-frequency continuous friction texture
    brush_mask = (
        (~claimed)
        & (frm_aud_rms_db > active_thresh)
        & (frm_high_ratio >= 0.45)
        & (frm_centroid >= 2800.0)
    )
    for a, b, t0, t1 in _merge_intervals(brush_mask, times, hop_s, max_gap_s=0.18, min_dur_s=0.28):
        avg_flat = float(np.mean(frm_flatness[a : b + 1]))
        avg_high = float(np.mean(frm_high_ratio[a : b + 1]))
        claimed[a : b + 1] = True
        conf = 0.70 + 0.24 * min(1.0, (avg_high - 0.40) * 1.1 + avg_flat * 0.4)
        markers.append(
            make_marker(
                f"asmr_{seq}",
                "brushing",
                t0,
                t1,
                conf,
                f"连续摩擦/刷擦纹理（高频占比 {int(avg_high * 100)}%，禁用强门限）",
            )
        )
        seq += 1

    # (E) Whisper: remaining active voice/breath-band segments (mid-band dominant or soft modulated air)
    whisper_mask = (
        (~claimed)
        & (frm_aud_rms_db > active_thresh)
        & (frm_mid_ratio + frm_high_ratio >= 0.45)
    )
    for a, b, t0, t1 in _merge_intervals(whisper_mask, times, hop_s, max_gap_s=0.25, min_dur_s=0.25):
        avg_cent = float(np.mean(frm_centroid[a : b + 1]))
        avg_flat = float(np.mean(frm_flatness[a : b + 1]))
        avg_mid = float(np.mean(frm_mid_ratio[a : b + 1]))
        claimed[a : b + 1] = True
        is_voice_like = (450.0 <= avg_cent <= 4500.0) and (avg_mid >= 0.25 or avg_flat >= 0.08)
        conf = (0.74 + 0.18 * min(1.0, avg_mid)) if is_voice_like else 0.56
        markers.append(
            make_marker(
                f"asmr_{seq}",
                "whisper",
                t0,
                t1,
                conf,
                f"近场耳语/气声段（质心 {int(avg_cent)} Hz，建议柔化齿音并保留呼吸）",
            )
        )
        seq += 1

    # (F) Loopable candidate: steadiest non-anomaly textured region >= 0.9s with similar start/end spectra
    min_loop_frames = max(8, int(round(0.9 / hop_s)))
    if num_frames >= min_loop_frames:
        best_score = -1.0
        best_span = None
        candidate_len = min(num_frames, max(min_loop_frames, int(round(min(2.5, dur_s * 0.45) / hop_s))))
        step = max(2, candidate_len // 6)
        for s in range(0, num_frames - candidate_len + 1, step):
            e = s + candidate_len - 1
            if np.any(anom_mask[s : e + 1]):
                continue
            seg_rms = frm_aud_rms_db[s : e + 1]
            if float(np.mean(seg_rms)) <= active_thresh + 0.5:
                continue
            std_rms = float(np.std(seg_rms))
            head_spec = np.mean(frm_mags[s : s + 4], axis=0)
            tail_spec = np.mean(frm_mags[e - 3 : e + 1], axis=0)
            cos_sim = float(
                np.dot(head_spec, tail_spec)
                / (np.linalg.norm(head_spec) * np.linalg.norm(tail_spec) + 1e-12)
            )
            stability = max(0.0, 1.0 - std_rms / 10.0)
            score = 0.55 * cos_sim + 0.45 * stability
            if score > best_score:
                best_score = score
                best_span = (s, e, cos_sim, std_rms)
        if best_span is not None and best_score >= 0.55:
            s, e, cos_sim, std_rms = best_span
            markers.append(
                make_marker(
                    f"asmr_{seq}",
                    "loopable",
                    float(times[s]),
                    float(times[e]) + hop_s,
                    min(0.92, max(0.55, best_score)),
                    f"能量与频谱平稳（首尾相似度 {int(cos_sim * 100)}%，适合无缝循环）",
                )
            )
            seq += 1

    markers.sort(key=lambda m: (m["start"], m["category"] != "anomaly"))

    # 3. Quality Check Report & Preset Recommendation
    checks: list[dict[str, Any]] = []
    score = 100

    # Check 1: True Peak / Clipping
    if tp_db > -1.0:
        checks.append({
            "id": "true_peak",
            "title": "削波与真峰值保护",
            "status": "fail",
            "value": f"{tp_db:.1f} dBTP",
            "detail": "存在削波或极高真峰值风险，耳机佩戴时易刺耳。",
            "suggestion": "启用 ASMR 真峰值限制（建议 -3 至 -4 dBTP）。",
        })
        score -= 28
    elif tp_db > -2.5:
        checks.append({
            "id": "true_peak",
            "title": "削波与真峰值保护",
            "status": "warn",
            "value": f"{tp_db:.1f} dBTP",
            "detail": "真峰值偏高，助眠或耳语场景建议留出更多安全余量。",
            "suggestion": "将真峰值目标设为 -3 dBTP（助眠型设 -4 dBTP）。",
        })
        score -= 10
    else:
        checks.append({
            "id": "true_peak",
            "title": "削波与真峰值保护",
            "status": "pass",
            "value": f"{tp_db:.1f} dBTP",
            "detail": "真峰值处于 ASMR 舒适安全线内，无削波。",
            "suggestion": "",
        })

    # Check 2: Sudden loudness spikes (>8 dB)
    spike_markers = [m for m in markers if m["category"] == "anomaly"]
    max_jump = round(float(np.max(jump_db)), 1) if len(jump_db) else 0.0
    if spike_markers or max_jump > 10.0:
        times_str = "、".join(f"{m['timelineStart']:.2f}s" for m in spike_markers[:3])
        checks.append({
            "id": "sudden_spike",
            "title": "突发响度跳变检测",
            "status": "fail" if tp_db > -2.0 or max_jump > 14.0 else "warn",
            "value": f"+{max_jump:.1f} dB（{len(spike_markers)} 处异常）",
            "detail": f"检测到突发高音量或爆音尖峰{f'（位于 {times_str}）' if times_str else ''}，容易惊扰听众。",
            "suggestion": "点击时间轴红色异常标记定位试听，并启用真峰值保护与温和动态控制。",
        })
        score -= 20 if len(spike_markers) >= 1 else 10
    else:
        checks.append({
            "id": "sudden_spike",
            "title": "突发响度跳变检测",
            "status": "pass",
            "value": f"+{max_jump:.1f} dB",
            "detail": "整体能量过渡平稳，未检出惊扰性突发尖峰。",
            "suggestion": "",
        })

    # Check 3: Integrated loudness comfort
    if lufs > -16.0:
        checks.append({
            "id": "loudness",
            "title": "ASMR 响度舒适度",
            "status": "warn",
            "value": f"{lufs:.1f} LUFS",
            "detail": "整体响度偏高（偏向播客/口播标准），近耳聆听易疲劳。",
            "suggestion": "ASMR 推荐 -21 至 -26 LUFS，助眠型建议 -26 LUFS。",
        })
        score -= 12
    elif lufs < -34.0:
        checks.append({
            "id": "loudness",
            "title": "ASMR 响度舒适度",
            "status": "warn",
            "value": f"{lufs:.1f} LUFS",
            "detail": "整体响度偏低，可能需要温和提升目标响度。",
            "suggestion": "使用 ASMR 预设温和校准至 -24 至 -22 LUFS，同时注意底噪上限。",
        })
        score -= 8
    else:
        checks.append({
            "id": "loudness",
            "title": "ASMR 响度舒适度",
            "status": "pass",
            "value": f"{lufs:.1f} LUFS",
            "detail": "整体响度位于 ASMR 舒适区间。",
            "suggestion": "",
        })

    # Check 4: Stereo / Binaural integrity
    if stream_info["channels"] == 1:
        checks.append({
            "id": "stereo_binaural",
            "title": "双耳立体声与相位",
            "status": "warn",
            "value": "单声道源",
            "detail": "源素材为单声道；如需空间移动感，可在双耳 3D 预设中关闭「保护原双耳」后按需启用空间定位。",
            "suggestion": "若本为双耳录制，请核对是否误导出了单声道。",
        })
        score -= 6
    elif stereo_corr < -0.25:
        checks.append({
            "id": "stereo_binaural",
            "title": "双耳立体声与相位",
            "status": "fail",
            "value": f"相关性 {stereo_corr:.2f}",
            "detail": "左右声道存在明显反相风险，耳机听感可能发虚或头晕。",
            "suggestion": "检查录音接线或外部插件相位，避免叠加非联动立体声效果。",
        })
        score -= 18
    elif abs(channel_balance_db) > 6.5:
        checks.append({
            "id": "stereo_binaural",
            "title": "双耳立体声与相位",
            "status": "warn",
            "value": f"声道差 {channel_balance_db:+.1f} dB",
            "detail": "左右声道长期电平偏差较大（若为有意单侧耳语则属正常）。",
            "suggestion": "人工试听确认是否为刻意单侧耳语，否则微调声像或增益平衡。",
        })
        score -= 6
    else:
        checks.append({
            "id": "stereo_binaural",
            "title": "双耳立体声与相位",
            "status": "pass",
            "value": f"相关性 {stereo_corr:.2f} · 差 {channel_balance_db:+.1f} dB",
            "detail": "双声道独立性良好且相位健康，已保护立体声/双耳空间信息。",
            "suggestion": "",
        })

    # Check 5: Noise floor & low-frequency rumble
    if noise_floor_db > -40.0 or rumble_ratio_db > -12.0:
        checks.append({
            "id": "noise_rumble",
            "title": "稳态底噪与低频震动",
            "status": "warn",
            "value": f"底噪 {noise_floor_db:.1f} dBFS · 低频 {rumble_ratio_db:.1f} dB",
            "detail": "检测到较明显稳态底噪或 65 Hz 以下低频隆隆声/手持震动。",
            "suggestion": "启用 35–55 Hz 高通滤波与 2–4 dB 轻度降噪（切忌强门限）。",
        })
        score -= 10
    else:
        checks.append({
            "id": "noise_rumble",
            "title": "稳态底噪与低频震动",
            "status": "pass",
            "value": f"底噪 {noise_floor_db:.1f} dBFS",
            "detail": "底噪洁净且低频震动轻微，保持自然房间氛围即可。",
            "suggestion": "",
        })

    # Check 6: Over-processing / artifact risk on current clip config
    cur_asmr = c.get("asmr") or {}
    risk_notes = []
    if c.get("denoise") and cur_asmr.get("enabled") and float(cur_asmr.get("denoiseDb", 0)) > 0:
        risk_notes.append("同时开启了旧版 FFmpeg 频谱降噪与 ASMR 降噪，可能叠加产生金属伪影")
    if cur_asmr.get("enabled") and float(cur_asmr.get("denoiseDb", 0)) > 6:
        risk_notes.append(f"当前降噪幅度 {cur_asmr['denoiseDb']} dB 偏大，请对听确认未损高频空气感")
    if cur_asmr.get("enabled") and float(cur_asmr.get("compressionRatio", 1)) > 2.0 and not cur_asmr.get("preserveTransients", True):
        risk_notes.append("压缩比偏高且关闭了瞬态保护，可能导致敲击/摩擦触发音发闷")
    if c.get("normalize") and cur_asmr.get("enabled"):
        risk_notes.append("同时开启了播客级 -16 LUFS 标准化与 ASMR 优化，建议关闭旧版标准化")
    if risk_notes:
        checks.append({
            "id": "artifact_risk",
            "title": "降噪伪影与过度处理检查",
            "status": "warn",
            "value": f"{len(risk_notes)} 项提醒",
            "detail": "；".join(risk_notes) + "。",
            "suggestion": "使用「片段原声 / 工程混音」等响度 A/B 试听对比细节。",
        })
        score -= 8
    else:
        checks.append({
            "id": "artifact_risk",
            "title": "降噪伪影与过度处理检查",
            "status": "pass",
            "value": "参数温和",
            "detail": "未发现叠加重度降噪或过度压缩风险。",
            "suggestion": "",
        })

    # Recommend starting preset based on detected content
    cat_dur: dict[str, float] = {k: 0.0 for k in ASMR_MARKER_CATEGORIES}
    for m in markers:
        cat_dur[m["category"]] += m["end"] - m["start"]

    if stream_info["channels"] >= 2 and stereo_corr < 0.55 and abs(channel_balance_db) <= 8.0 and cat_dur["tapping"] < 0.3 and cat_dur["brushing"] < 0.3:
        rec_preset = "binaural"
        rec_reason = "检测到明显的宽立体声/双耳空间差异，推荐以「双耳型 3D」为起点严格保护相位。"
    elif cat_dur["tapping"] >= max(cat_dur["brushing"], cat_dur["whisper"], 0.15):
        rec_preset = "tapping"
        rec_reason = "检测到明显的清脆敲击瞬态，推荐「敲击型」以慢启动压缩保留起音并限制异常尖峰。"
    elif cat_dur["brushing"] >= max(cat_dur["whisper"], 0.25):
        rec_preset = "brushing"
        rec_reason = "检测到连续高频摩擦纹理，推荐「摩擦型」极轻降噪并启用 55 Hz 高通减手持震动。"
    elif len(spike_markers) >= 2 and lufs < -22.0:
        rec_preset = "sleep"
        rec_reason = "低响度素材中存在多处突发尖峰，推荐「助眠型」以 -4 dBTP 护栏防止惊扰。"
    else:
        rec_preset = "whisper"
        rec_reason = "以近场人声/综合 ASMR 触发音为主，推荐「耳语型」温和起点预设。"

    score = max(0, min(100, score))
    overall_status = (
        "fail"
        if any(x["status"] == "fail" for x in checks)
        else ("warn" if any(x["status"] == "warn" for x in checks) else "pass")
    )

    return {
        "project": doc["id"],
        "revision": doc["revision"],
        "clipId": c["id"],
        "clipName": c["name"],
        "mode": mode,
        "metrics": {
            "sampleRate": stream_info["sampleRate"],
            "analysisSampleRate": RATE,
            "channels": stream_info["channels"],
            "durationSec": round(dur_s, 3),
            "rmsDb": rms_db,
            "lufs": lufs,
            "shortTermMaxDb": short_term_max_db,
            "truePeakDb": tp_db,
            "noiseFloorDb": noise_floor_db,
            "dynamicRangeDb": dynamic_range_db,
            "stereoCorrelation": stereo_corr,
            "channelBalanceDb": channel_balance_db,
            "lowRumbleRatioDb": rumble_ratio_db,
        },
        "markers": markers,
        "summary": {
            cat: sum(1 for m in markers if m["category"] == cat)
            for cat in ASMR_MARKER_CATEGORIES
        },
        "quality": {
            "status": overall_status,
            "score": score,
            "recommendedPreset": rec_preset,
            "recommendedReason": rec_reason,
            "checks": checks,
        },
        "disclaimer": "自动触发音检测与推荐参数为辅助起点，低置信度标记与最终听感请通过「工程混音 / 片段原声」人工试听复核。",
    }


# ---------------------------------------------------------------------------
# Seamless Loop Generator
# ---------------------------------------------------------------------------


def create_asmr_loop_asset(
    doc: dict[str, Any],
    clip_id: str,
    repeats: int = 3,
    crossfade_ms: int = 150,
    apply_asmr: bool = True,
) -> dict[str, Any]:
    """Generate a click-free equal-power crossfaded seamless loop WAV and register it as a derived asset."""
    c = item(doc["clips"], clip_id)
    repeats_i = int(bounded(repeats, 2, 16))
    xfade_ms = int(bounded(crossfade_ms, 0, 2000))

    src_path = (docpath(doc["id"]).parent / doc["assets"][c["asset"]]["path"]).resolve()
    stereo = _decode_span_stereo(src_path, int(c["sourceIn"]), int(c["sourceOut"]))
    if len(stereo) < 2400:
        raise ValueError("片段过短（至少 50 ms），无法制作无缝循环")

    if apply_asmr and c.get("asmr") and c["asmr"].get("enabled"):
        stereo = process_asmr_stereo(stereo, RATE, c["asmr"])

    seg_len = len(stereo)
    xfade = min(int(round(xfade_ms * RATE / 1000.0)), seg_len // 3)
    if xfade > 0:
        t = np.linspace(0.0, 0.5 * math.pi, xfade, dtype=np.float32)
        fade_out = np.cos(t)[:, None]
        fade_in = np.sin(t)[:, None]
    else:
        fade_out = fade_in = None

    total_len = seg_len * repeats_i - xfade * (repeats_i - 1)
    out = np.zeros((total_len, 2), dtype=np.float32)
    seam_positions: list[int] = []

    cursor = 0
    for r in range(repeats_i):
        piece = stereo.copy()
        if r == 0:
            out[:seg_len] = piece
            cursor = seg_len
        else:
            if xfade > 0:
                seam_start = cursor - xfade
                seam_positions.append(seam_start + xfade // 2)
                out[seam_start:cursor] = (
                    out[seam_start:cursor] * fade_out + piece[:xfade] * fade_in
                )
                out[cursor : cursor + seg_len - xfade] = piece[xfade:]
                cursor += seg_len - xfade
            else:
                seam_positions.append(cursor)
                out[cursor : cursor + seg_len] = piece
                cursor += seg_len

    # Gentle 4ms edge de-click fade at outer ends
    edge = min(192, len(out) // 10)
    if edge > 1:
        ramp = np.linspace(0.0, 1.0, edge, dtype=np.float32)[:, None]
        out[:edge] *= ramp
        out[-edge:] *= ramp[::-1]

    out = np.clip(out, -1.0, 1.0).astype(np.float32)

    # Seam click & continuity verification
    max_jump = 0.0
    max_rms_delta_db = 0.0
    for sp in seam_positions:
        lo = max(1, sp - 240)
        hi = min(len(out) - 1, sp + 240)
        diffs = np.max(np.abs(np.diff(out[lo:hi], axis=0)))
        max_jump = max(max_jump, float(diffs))
        pre_rms = math.sqrt(float(np.mean(out[max(0, sp - 1200) : sp] ** 2)) + 1e-12)
        post_rms = math.sqrt(float(np.mean(out[sp : min(len(out), sp + 1200)] ** 2)) + 1e-12)
        max_rms_delta_db = max(max_rms_delta_db, abs(_db(post_rms) - _db(pre_rms)))

    # Save into isolated asset folder inside STUDIO_HOME/assets
    safe_base = re.sub(r"[^\w\- .一-鿿]", "_", Path(c["name"]).stem)[:48].strip(" .") or "asmr"
    folder = ROOT / "assets" / uid()
    folder.mkdir(parents=True, exist_ok=True)
    out_path = folder / f"{safe_base}_无缝循环x{repeats_i}.wav"
    _write_wav_24(out_path, out, RATE)

    orig_credit = copy.deepcopy(doc["assets"][c["asset"]].get("attribution") or {})
    loop_credit = {
        **orig_credit,
        "derivedFrom": c["asset"],
        "variant": f"ASMR 无缝循环 ×{repeats_i}（交叉淡化 {xfade_ms}ms）",
    }
    asset_rec = register(out_path, attribution=loop_credit, name=out_path.name)

    return {
        "asset": asset_rec,
        "repeats": repeats_i,
        "crossfadeMs": xfade_ms,
        "durationSec": round(len(out) / RATE, 3),
        "samples": len(out),
        "seamCheck": {
            "passed": max_jump < 0.35,
            "maxJumpDb": round(_db(max_jump), 2),
            "rmsDeltaDb": round(max_rms_delta_db, 2),
            "seams": len(seam_positions),
        },
    }
