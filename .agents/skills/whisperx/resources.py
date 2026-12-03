"""Pinned public model sources and the data files needed for WhisperX alignment."""

import hashlib
import io
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

ASR_REVISIONS = {
    "tiny": "d90ca5fe260221311c53c58e660288d3deb8d356",
    "small": "536b0662742c02347bc0e980a01041f333bce120",
}
ZH_REPO = "jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn"
ZH_REVISION = "99ccb2737be22b8bb50dcfcc39ad4d567fb90cfd"
PUNKT_REVISION = "550b6625bcef1f2abff2ff770a5a0d272c9c6b2a"
PUNKT_HASH = "e57f64187974277726a3417ca6f181ec5403676c717672eef6a748a7b20e0106"


def asr_source(name, cache):
    """Use local/custom WhisperX models as supplied; freeze our documented aliases."""
    from huggingface_hub import snapshot_download

    if Path(name).is_dir():
        return str(Path(name).resolve())
    if name not in ASR_REVISIONS:
        return name
    return snapshot_download(
        f"Systran/faster-whisper-{name}", revision=ASR_REVISIONS[name],
        cache_dir=cache, allow_patterns=["config.json", "model.bin", "tokenizer.json", "vocabulary.*"],
    )


def alignment_source(language, name, cache):
    from huggingface_hub import snapshot_download

    if name and Path(name).is_dir():
        return str(Path(name).resolve())
    if (name is None and language == "zh") or name == ZH_REPO:
        return snapshot_download(
            ZH_REPO, revision=ZH_REVISION, cache_dir=cache,
            allow_patterns=["config.json", "preprocessor_config.json", "pytorch_model.bin",
                            "special_tokens_map.json", "vocab.json"],
        )
    return name


def prepare_sentence_tokenizer(language, cache):
    """Install only the four data tables for the selected language. No pickle files."""
    from filelock import FileLock
    import nltk
    from whisperx.utils import PUNKT_LANGUAGES

    lang = PUNKT_LANGUAGES.get(language, "english")
    base = cache / "nltk"
    lang_dir = base / "tokenizers" / "punkt_tab" / lang
    lang_dir.mkdir(parents=True, exist_ok=True)
    nltk.data.path.insert(0, str(base))
    names = ("abbrev_types.txt", "collocations.tab", "ortho_context.tab", "sent_starters.txt")
    with FileLock(str(base / "punkt.lock")):
        if all((lang_dir / n).is_file() for n in names):
            return
        url = f"https://raw.githubusercontent.com/nltk/nltk_data/{PUNKT_REVISION}/packages/tokenizers/punkt_tab.zip"
        with urlopen(url, timeout=90) as response:
            blob = response.read(4_319_077)
        if hashlib.sha256(blob).hexdigest() != PUNKT_HASH:
            raise ValueError("NLTK punkt_tab archive checksum mismatch")
        with ZipFile(io.BytesIO(blob)) as archive:
            for n in names:
                dest = lang_dir / n
                tmp = dest.with_suffix(".part")
                tmp.write_bytes(archive.read(f"punkt_tab/{lang}/{n}"))
                tmp.replace(dest)
