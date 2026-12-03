"""Run the pinned DeepFilterNet3 CPU engine and write a time-aligned dialogue stem."""

import argparse
import hashlib
import json
import math
import mmap
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
from urllib.request import Request, urlopen
import wave
from array import array
from bisect import bisect_left


VERSION = "0.5.6"
ASSET = f"deep-filter-{VERSION}-x86_64-pc-windows-msvc.exe"
URL = f"https://github.com/Rikorose/DeepFilterNet/releases/download/v{VERSION}/{ASSET}"
SHA256 = "75e11fa16445f560cb6b021521ddb89e89270d13b83089705d98776f58fd7915"
ASSET_BYTES = 26_912_256
RATE = 48_000
# v0.5.6 standard DeepFilterNet3: FFT=960, hop=480, model lookahead=2 hops.
HOP = 480
DELAY = 1_440
BLOCK = 120 * RATE
WARMUP = 5 * RATE
BLEND = RATE // 10


def default_cache():
    home = os.environ.get("STUDIO_HOME")
    if not home:
        home = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "AI Audio Studio"
    return Path(home) / "models" / "deepfilternet" / VERSION


def verified(path):
    if not path.is_file() or path.stat().st_size != ASSET_BYTES:
        return False
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == SHA256


def engine(cache, offline):
    if sys.platform != "win32" or platform.machine().lower() not in {"amd64", "x86_64"}:
        raise ValueError("This project currently pins the Windows x64 release of deep-filter.")
    target = cache / ASSET
    if verified(target):
        return target
    if offline:
        raise ValueError(f"No verified engine in {cache}; run setup online first.")
    cache.mkdir(parents=True, exist_ok=True)
    print(f"Fetching DeepFilterNet v{VERSION} ({ASSET_BYTES:,} bytes) from GitHub...", file=sys.stderr)
    request = Request(URL, headers={"User-Agent": "AI-Audio-Studio/1.0"})
    with tempfile.TemporaryDirectory(dir=cache) as staging:
        pending = Path(staging) / ASSET
        with urlopen(request, timeout=60) as response, pending.open("xb") as dest:
            shutil.copyfileobj(response, dest, length=1024 * 1024)
        if not verified(pending):
            raise ValueError("The downloaded DeepFilterNet binary did not match its pinned SHA-256.")
        try:
            os.replace(pending, target)
        except PermissionError:
            # An overlapping run may already be executing the same verified binary on Windows.
            if not verified(target):
                raise
    return target


def run(args):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE).stdout


def probe_audio(source):
    result = run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
                  "stream=channels:format=duration", "-of", "json", str(source)])
    info = json.loads(result)
    streams = info["streams"]
    if not streams or streams[0].get("channels") not in (1, 2):
        raise ValueError("Select a mono or stereo dialogue file; surround sources need an explicit downmix.")
    duration = info.get("format", {}).get("duration")
    seconds = float(duration) if duration not in (None, "N/A") else None
    grid = round(seconds * RATE) if seconds is not None and math.isfinite(seconds) and seconds > 0 else None
    return streams[0]["channels"], grid


def crossfade(left, right, channels):
    a, b = array("h", left), array("h", right)
    frames = len(a) // channels
    for i in range(len(a)):
        alpha = (i // channels + 1) / (frames + 1)
        a[i] = round((1 - alpha) * a[i] + alpha * b[i])
    return a.tobytes()


def guard_digital_silence(raw, frames, channels, carrier):
    """Advance the native delayed state through silent hops; remember the original zero spans."""
    stride = 4 * channels
    zero = bytes(HOP * stride)
    spans = []
    with raw.open("r+b") as f, mmap.mmap(f.fileno(), 0) as data:
        for start in range(0, frames, HOP):
            stop = min(start + HOP, frames)
            a, b = start * stride, stop * stride
            if data[a:b] != zero[:b - a]:
                continue
            data[a:b] = carrier[:b - a]
            if spans and spans[-1][1] == start:
                spans[-1] = (spans[-1][0], stop)
            else:
                spans.append((start, stop))
    return spans


def restore_digital_silence(pcm, start, end, channels, spans):
    # The previous span can cross this block's left edge.
    idx = max(0, bisect_left(spans, (start,)) - 1)
    while idx < len(spans) and spans[idx][0] < end:
        a, b = spans[idx]
        left, right = max(a, start), min(b, end)
        if left < right:
            offset = (left - start) * 2 * channels
            count = (right - left) * 2 * channels
            pcm[offset:offset + count] = bytes(count)
        idx += 1


def enhance(source, output, binary, channels, grid, limit):
    with tempfile.TemporaryDirectory(prefix=".studio-deepfilter-", dir=output.parent) as temp:
        scratch = Path(temp)
        raw = scratch / "decoded.f32"
        wav = scratch / "chunk.wav"
        enhanced = scratch / "processed"
        completed = scratch / "complete.wav"
        ffmpeg = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error"]
        run([*ffmpeg, "-i", str(source), "-map", "0:a:0", "-ar", str(RATE),
             "-c:a", "pcm_f32le", "-f", "f32le", str(raw)])
        decoded = raw.stat().st_size // (4 * channels)
        if decoded == 0:
            raise ValueError("The input did not decode to any audio frames.")
        frames = grid if grid and abs(grid - decoded) == 1 else decoded
        if grid is not None and abs(grid - decoded) > 1:
            print(f"Container timeline is {grid} frames, decoded audio is {decoded}; "
                  "keeping decoded length. Check alignment before replacing a clip source.", file=sys.stderr)
        if frames * channels * 2 > 0xFFFFFFFF - 36:
            raise ValueError("This PCM WAV exceeds the RIFF size limit; process separate programme reels.")
        # The native runner short-circuits all-zero analysis hops *before* advancing its
        # delayed output. A very low Nyquist-frequency tail flushes the last speech frames.
        # Only real programme frames are copied to the deliverable.
        with raw.open("ab") as f:
            if frames > decoded:
                f.write(bytes(4 * channels))
            flush = array("f", ([0.0005] * channels + [-0.0005] * channels) * ((DELAY + HOP) // 2))
            f.write(flush.tobytes())
        # At attenuation <0.01 dB the native engine bypasses its delayed processing.
        delay = DELAY if limit >= 0.01 else 0
        silence = guard_digital_silence(raw, frames, channels, flush.tobytes()) if delay else []
        previous = b""
        with wave.open(str(completed), "wb") as dest:
            dest.setparams((channels, 2, RATE, frames, "NONE", "not compressed"))
            for start in range(0, frames, BLOCK):
                end = min(start + BLOCK, frames)
                tail = min(BLEND, frames - end)
                begin = max(0, start - WARMUP)
                # -D removes delay from the FRONT; upstream does not flush the last short hop.
                # Include real lookahead at inner boundaries and flush past the actual end.
                needed = end + tail - begin + delay
                padded = ((needed + HOP - 1) // HOP) * HOP
                run([*ffmpeg, "-y", "-f", "f32le", "-ar", str(RATE), "-ac", str(channels),
                     "-skip_initial_bytes", str(4 * channels * begin), "-i", str(raw),
                     "-af", f"atrim=end_sample={padded}",
                     "-c:a", "pcm_f32le", str(wav)])
                compensate = ["--compensate-delay"] if delay else []
                run([str(binary), *compensate, "--atten-lim-db", str(limit),
                     "--output-dir", str(enhanced), str(wav)])
                with wave.open(str(enhanced / wav.name), "rb") as reader:
                    if (reader.getnchannels(), reader.getsampwidth(), reader.getframerate()) != (channels, 2, RATE):
                        raise ValueError("Unexpected DeepFilterNet output format.")
                    if reader.getnframes() < end + tail - begin:
                        raise ValueError("DeepFilterNet produced too few frames after delay compensation.")
                    reader.setpos(start - begin)
                    overlap = len(previous) // (2 * channels)
                    body = bytearray()
                    if overlap:
                        body.extend(crossfade(previous, reader.readframes(overlap), channels))
                    body.extend(reader.readframes(end - start - overlap))
                    restore_digital_silence(body, start, end, channels, silence)
                    dest.writeframesraw(body)
                    previous = reader.readframes(tail)
            if dest.tell() != frames:
                raise ValueError("Output length differs from the decoded source.")
        # Windows rename fails if the destination appeared while processing.
        os.rename(completed, output)
    return decoded, frames


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    setup = actions.add_parser("setup", help="Fetch or verify the engine and its embedded model.")
    process = actions.add_parser("denoise", help="Enhance the first mono/stereo audio stream.")
    for action in (setup, process):
        action.add_argument("--cache-dir", type=Path, default=default_cache())
        action.add_argument("--offline", action="store_true", help="Use the verified cache only.")
    process.add_argument("input", type=Path)
    process.add_argument("--out", required=True, type=Path)
    process.add_argument("--atten-lim-db", type=float, default=12, metavar="DB",
                         help="Maximum attenuation, 0 to 100 dB (default: 12).")
    args = parser.parse_args()
    try:
        if args.action == "denoise":
            source = args.input.expanduser().resolve(strict=True)
            output = args.out.expanduser().absolute()
            if not source.is_file() or output.suffix.lower() != ".wav":
                raise ValueError("Provide an audio input file and a .wav output path.")
            if os.path.lexists(output):
                raise FileExistsError(f"Output already exists: {output}")
            if not math.isfinite(args.atten_lim_db) or not 0 <= args.atten_lim_db <= 100:
                raise ValueError("--atten-lim-db must be in [0, 100].")
            channels, grid = probe_audio(source)
        binary = engine(args.cache_dir.expanduser().resolve(), args.offline)
        result = {"engine": "DeepFilterNet", "version": VERSION, "model": "DeepFilterNet3",
                  "binary": str(binary), "sha256": SHA256}
        if args.action == "denoise":
            output.parent.mkdir(parents=True, exist_ok=True)
            decoded, frames = enhance(source, output, binary, channels, grid, args.atten_lim_db)
            result.update(file=str(output), source=str(source), sampleRate=RATE, channels=channels,
                          bitDepth=16, frames=frames, decodedFrames=decoded, sourceGridFrames=grid,
                          gridAdjustmentFrames=frames - decoded, attenLimitDb=args.atten_lim_db)
        print(json.dumps(result, ensure_ascii=True))
    except (ValueError, OSError, subprocess.SubprocessError, wave.Error) as exc:
        print(f"DeepFilterNet: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
