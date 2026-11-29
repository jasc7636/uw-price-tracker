"""OCR engines behind one Protocol, and the factory that builds them by name."""

from pathlib import Path

import cv2

from uncharted_waters_ocr.ocr.protocol import Box, Image, OcrEngine, TextLine

__all__ = [
    "ENGINE_NAMES",
    "Box",
    "EngineUnavailable",
    "Image",
    "OcrEngine",
    "TextLine",
    "build_engine",
    "missing_model_files",
    "required_model_files",
]

TESSERACT_ENGINES = ("tessdata_best", "tessdata_fast")
ENGINE_NAMES = ("rapidocr", *TESSERACT_ENGINES)

MODEL_FILES_DIR = Path("models")
"""Engine model files (ONNX weights, tessdata), relative to the working directory.

``scripts/download_models.py`` fills it; engines never download anything themselves.
"""

RAPIDOCR_DET_MODEL = MODEL_FILES_DIR / "rapidocr" / "ch_PP-OCRv5_det_mobile.onnx"
RAPIDOCR_REC_MODEL = MODEL_FILES_DIR / "rapidocr" / "en_PP-OCRv5_rec_mobile.onnx"


class EngineUnavailable(RuntimeError):
    """The requested engine can't be built in this installation."""


def tessdata_dir(name: str) -> Path:
    """The tessdata folder of a Tesseract engine: ``models/tessdata_best`` or ``models/tessdata_fast``."""
    return MODEL_FILES_DIR / name


def required_model_files(name: str) -> list[Path]:
    """The model files the named engine loads, relative to the working directory."""
    if name == "rapidocr":
        return [RAPIDOCR_DET_MODEL, RAPIDOCR_REC_MODEL]
    if name in TESSERACT_ENGINES:
        return [tessdata_dir(name) / "eng.traineddata"]
    raise _unknown_engine(name)


def missing_model_files(name: str) -> list[Path]:
    """The named engine's model files that aren't there (yet)."""
    return [path for path in required_model_files(name) if not path.is_file()]


def build_engine(name: str) -> OcrEngine:
    """Build the named engine once; it is then reused for every image of the run.

    Also caps OpenCV to one thread, before any engine work, so that timings carry
    over to a server running one worker per process.
    """
    cv2.setNumThreads(1)
    if name == "rapidocr":
        try:
            from uncharted_waters_ocr.ocr.rapidocr import RapidOcrEngine
        except ImportError as exc:
            raise EngineUnavailable(
                f"engine 'rapidocr' needs the rapidocr extra: pip install -e .[rapidocr] ({exc})"
            ) from exc
        _check_model_files(name)
        return RapidOcrEngine(RAPIDOCR_DET_MODEL, RAPIDOCR_REC_MODEL)
    if name in TESSERACT_ENGINES:
        try:
            from uncharted_waters_ocr.ocr.tesseract import TesseractEngine
        except ImportError as exc:
            raise EngineUnavailable(
                f"engine '{name}' needs the tesseract extra: pip install -e .[tesseract] ({exc})"
            ) from exc
        _check_model_files(name)
        return TesseractEngine(name, tessdata_dir(name))
    raise _unknown_engine(name)


def _unknown_engine(name: str) -> EngineUnavailable:
    return EngineUnavailable(f"unknown engine '{name}'; choose one of {', '.join(ENGINE_NAMES)}")


def _check_model_files(name: str) -> None:
    missing = missing_model_files(name)
    if missing:
        raise EngineUnavailable(
            f"engine '{name}' is missing model files {', '.join(map(str, missing))} "
            f"(relative to {Path.cwd()}); run: python scripts/download_models.py"
        )
