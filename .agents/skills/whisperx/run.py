"""Transcribe a source recording with WhisperX and optionally label its speakers."""

import argparse
import contextlib
import gc
import hashlib
from importlib import metadata
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
REQUIREMENTS = HERE / "requirements.txt"


def arguments():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path, help="Full original local recording")
    p.add_argument("--output", type=Path, required=True, help="New UTF-8 JSON transcript")
    p.add_argument("--language", default="auto", help="Language code, e.g. zh; default: detect")
    p.add_argument("--model", default="small", help="Multilingual ASR size, HF model ID, or local CT2 directory")
    p.add_argument("--align-model", help="Language-matched CTC model ID or offline directory")
    p.add_argument("--no-align", action="store_true", help="Return segment times only")
    p.add_argument("--diarize", action="store_true", help="Label speakers using the gated pyannote model")
    p.add_argument("--cache-dir", type=Path, help="Persistent local model cache")
    p.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
    p.add_argument("--threads", type=int, default=4)
    p.add_argument("--batch-size", type=int, default=4)
    a = p.parse_args()
    if not a.input.is_file() or a.output.exists():
        p.error("Input must exist and output must be a new file")
    if min(a.threads, a.batch_size) < 1:
        p.error("Threads and batch size must be positive")
    if a.no_align and a.align_model:
        p.error("--align-model requires alignment")
    return a


def runtime_ready():
    for line in REQUIREMENTS.read_text("utf8").splitlines():
        if not line or line.startswith("#"):
            continue
        name, version = line.split("==")
        try:
            if metadata.version(name).split("+")[0] != version:
                return False
        except metadata.PackageNotFoundError:
            return False
    return True


def consume(args):
    from resources import asr_source, alignment_source, prepare_sentence_tokenizer
    from silero_vad import get_speech_timestamps, load_silero_vad
    import torch
    import whisperx
    from whisperx.vads.silero import Silero

    class PackagedSilero(Silero):
        """Use the trusted wheel's VAD model with WhisperX's own VAD/chunking adapter."""
        def __init__(self):
            self.vad_onset = 0.5
            self.chunk_size = 30
            self.vad_pipeline = load_silero_vad()
            self.get_speech_timestamps = get_speech_timestamps

    if args.device == "cuda" and not torch.cuda.is_available():
        raise ValueError("CUDA is unavailable in this PyTorch environment; use --device cpu or a compatible CUDA runtime")
    token = None
    if args.diarize:
        from huggingface_hub import get_token
        token = get_token()
        if not token:
            raise ValueError("Speaker diarization needs HF_TOKEN or a local Hugging Face login and access to pyannote/speaker-diarization-community-1")

    home = Path(os.environ.get("STUDIO_HOME") or (Path(os.environ.get("LOCALAPPDATA", Path.home())) / "AI Audio Studio"))
    cache = (args.cache_dir or home / "models" / "whisperx").expanduser().resolve()
    hub = cache / "hub"
    hub.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(args.threads)
    source = args.input.resolve()
    stat = source.stat()
    with source.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    audio = whisperx.load_audio(str(source))
    if not len(audio):
        raise ValueError("The input has no decoded audio samples")
    model = whisperx.load_model(
        asr_source(args.model, hub), args.device, compute_type="int8" if args.device == "cpu" else "float16",
        language=None if args.language == "auto" else args.language,
        threads=args.threads, vad_model=PackagedSilero(), download_root=str(hub),
    )
    transcript = model.transcribe(audio, batch_size=args.batch_size)
    language = transcript["language"]
    del model
    gc.collect()
    if args.device == "cuda":
        torch.cuda.empty_cache()

    if not args.no_align and transcript["segments"]:
        selected = alignment_source(language, args.align_model, hub)
        aligner, info = whisperx.load_align_model(language, args.device, model_name=selected, model_dir=str(hub))
        prepare_sentence_tokenizer(language, cache)
        transcript = whisperx.align(transcript["segments"], aligner, info, audio, args.device)
        del aligner
        gc.collect()
    if args.diarize and transcript["segments"]:
        from whisperx.diarize import DiarizationPipeline, assign_word_speakers
        diarizer = DiarizationPipeline(token=token, device=args.device, cache_dir=str(hub))
        transcript = assign_word_speakers(diarizer(audio), transcript)

    segments = transcript["segments"]
    words = [word for seg in segments for word in seg.get("words", [])]
    aligned = any(w.get("start") is not None and w.get("end") is not None for w in words)
    diarized = any(seg.get("speaker") for seg in segments) or any(w.get("speaker") for w in words)
    for group in (segments, words):
        for item in group:
            for edge in ("start", "end"):
                if item.get(edge) is not None:
                    item[edge + "Sample"] = round(item[edge] * 48000)
    current = source.stat()
    if (stat.st_size, stat.st_mtime_ns) != (current.st_size, current.st_mtime_ns):
        raise ValueError("Source file changed during recognition")
    return {
        "engine": "whisperx", "version": metadata.version("whisperx"),
        "model": args.model, "language": language, "aligned": aligned,
        "diarized": diarized, "timeBase": "source_seconds",
        "sampleRate": 48000,
        "source": {"path": str(source), "sha256": digest, "durationSeconds": len(audio) / 16000},
        "segments": segments, "word_segments": words,
    }


def publish(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, suffix=".part") as tmp:
        temporary = Path(tmp.name)
    try:
        with temporary.open("w", encoding="utf8") as stream:
            json.dump(data, stream, ensure_ascii=False, allow_nan=False, indent=2)
        # Expose only a completed file and preserve a competing writer's output.
        if os.name == "nt":
            temporary.rename(path)
        else:
            os.link(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    args = arguments()
    if not runtime_ready():
        uv = shutil.which("uv")
        if not uv or os.getenv("STUDIO_WHISPERX_BOOTSTRAPPED"):
            raise ValueError("Install uv, or install requirements.txt in a separate Python 3.12 environment")
        return subprocess.call(
            [uv, "run", "--no-project", "--isolated", "--python", "3.12",
             "--with-requirements", str(REQUIREMENTS), "python", str(Path(__file__).resolve()), *sys.argv[1:]],
            env={**os.environ, "STUDIO_WHISPERX_BOOTSTRAPPED": "1"},
        )
    with contextlib.redirect_stdout(sys.stderr):
        result = consume(args)
    publish(args.output.resolve(), result)
    print(json.dumps({"output": str(args.output.resolve()), "language": result["language"],
                      "segments": len(result["segments"]), "words": len(result["word_segments"]),
                      "aligned": result["aligned"]}))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, RuntimeError, ValueError, ImportError) as error:
        print(f"WhisperX: {error}", file=sys.stderr)
        raise SystemExit(1)
