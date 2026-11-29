"""Fetch every OCR model file at a pinned version into the models folder.

Run once after installing, from the repository root:

    python scripts/download_models.py [--models-dir models]

Engines never download anything at run time; they fail with a hint to run this
script instead. Files already present with the expected SHA-256 are skipped, so
the script is safe to re-run. Standard library only, so that it also runs in a
Docker build step before the package is installed.
"""

import argparse
import hashlib
import sys
import urllib.request
from dataclasses import dataclass
from pathlib import Path

_RAPIDOCR = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5"
_TESSDATA = "https://github.com/tesseract-ocr/{repo}/raw/4.1.0/eng.traineddata"


@dataclass(frozen=True)
class ModelFile:
    path: str
    """Destination, relative to the models folder."""
    url: str
    sha256: str


MODEL_FILES = (
    # RapidOCR 3.10's own pinned models (rapidocr/default_models.yaml): PP-OCRv5
    # mobile detection and English recognition. No angle classifier.
    ModelFile(
        "rapidocr/ch_PP-OCRv5_det_mobile.onnx",
        f"{_RAPIDOCR}/det/ch_PP-OCRv5_det_mobile.onnx",
        "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae",
    ),
    ModelFile(
        "rapidocr/en_PP-OCRv5_rec_mobile.onnx",
        f"{_RAPIDOCR}/rec/en_PP-OCRv5_rec_mobile.onnx",
        "c3461add59bb4323ecba96a492ab75e06dda42467c9e3d0c18db5d1d21924be8",
    ),
    # Tesseract LSTM models, release 4.1.0 (the latest tag of both repositories).
    ModelFile(
        "tessdata_best/eng.traineddata",
        _TESSDATA.format(repo="tessdata_best"),
        "8280aed0782fe27257a68ea10fe7ef324ca0f8d85bd2fd145d1c2b560bcb66ba",
    ),
    ModelFile(
        "tessdata_fast/eng.traineddata",
        _TESSDATA.format(repo="tessdata_fast"),
        "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
    ),
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Download pinned OCR model files.")
    parser.add_argument("--models-dir", type=Path, default=Path("models"), help="target folder (default: ./models)")
    args = parser.parse_args(argv)

    failed = 0
    for model in MODEL_FILES:
        target = args.models_dir / model.path
        if target.is_file() and _sha256(target) == model.sha256:
            print(f"ok          {target}", file=sys.stderr)
            continue
        print(f"downloading {target} <- {model.url}", file=sys.stderr)
        try:
            _download(model, target)
        except (OSError, ValueError) as exc:
            print(f"error: {target}: {exc}", file=sys.stderr)
            failed += 1
    return 1 if failed else 0


def _download(model: ModelFile, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(target.name + ".part")
    request = urllib.request.Request(model.url, headers={"User-Agent": "model-download-script"})
    with urllib.request.urlopen(request, timeout=60) as response, partial.open("wb") as out:
        while chunk := response.read(1 << 20):
            out.write(chunk)
    if (actual := _sha256(partial)) != model.sha256:
        partial.unlink()
        raise ValueError(f"SHA-256 mismatch: expected {model.sha256}, got {actual}")
    partial.replace(target)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


if __name__ == "__main__":
    sys.exit(main())
