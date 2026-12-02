"""Run the bundled audio-production CLI, using this repository's FFmpeg skill."""

from pathlib import Path
import sys


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    sys.path.insert(0, str(root / "src"))
    from audio_production.cli import main

    args = sys.argv[1:]
    if args and args[0] in ("doctor", "plan", "run"):
        args[1:1] = ["--ffmpeg-skill", str(root.parent / "ffmpeg-skill")]
    sys.exit(main(args))
