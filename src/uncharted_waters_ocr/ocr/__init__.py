"""OCR engines behind one Protocol, and the factory that builds them by name."""

from pathlib import Path

import cv2

from uncharted_waters_ocr.ocr.protocol import Box, Image, OcrEngine, TextLine

__all__ = ["ENGINE_NAMES", "Box", "EngineUnavailable", "Image", "OcrEngine", "TextLine", "build_engine"]

ENGINE_NAMES = ("rapidocr", "tessdata_best", "tessdata_fast")

MODEL_FILES_DIR = Path("models")
"""Engine model files (ONNX weights, tessdata), relative to the working directory."""


class EngineUnavailable(RuntimeError):
    """The requested engine can't be built in this installation."""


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
        return RapidOcrEngine(MODEL_FILES_DIR / "rapidocr")
    if name in ENGINE_NAMES:
        raise EngineUnavailable(f"engine '{name}' is not yet available")
    raise EngineUnavailable(f"unknown engine '{name}'; choose one of {', '.join(ENGINE_NAMES)}")
