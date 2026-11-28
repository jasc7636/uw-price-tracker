"""The Pipeline: built once with an OCR engine, then turns one image path into one ImageResult."""

import logging
import time
from pathlib import Path
from typing import cast

import cv2
import numpy as np

from uncharted_waters_ocr.debug import DebugSink, classification_overlays
from uncharted_waters_ocr.models import ImageResult
from uncharted_waters_ocr.ocr import Image, OcrEngine
from uncharted_waters_ocr.screens.classifier import classify

log = logging.getLogger(__name__)


class ImageLoadError(Exception):
    """The file exists but can't be decoded as an image."""


class Pipeline:
    def __init__(self, engine: OcrEngine, debug: DebugSink | None = None) -> None:
        self._engine = engine
        self._debug = debug

    def process(self, path: Path) -> ImageResult:
        """Process one image. Never raises: any failure becomes an error in the result."""
        result = ImageResult(file=str(path), engine=self._engine.name)
        start = time.perf_counter()
        try:
            image = _load_image(path)
            result.timings.load = _ms_since(start)

            stage = time.perf_counter()
            classification = classify(image, self._engine)
            result.timings.classify = _ms_since(stage)
            result.screen = classification.screen
            result.warnings.extend(classification.warnings)
            log.debug("%s: %s, regions %s", path, classification.screen, classification.regions)

            # Segmentation and OCR of fields come in later slices.
            if self._debug is not None:
                self._debug.write(path, image, classification_overlays(classification), caption=f"screen: {classification.screen}")
        except Exception as exc:
            log.debug("failed to process %s", path, exc_info=True)
            result.errors.append(f"{type(exc).__name__}: {exc}")
        result.timings.total = _ms_since(start)
        return result


def _load_image(path: Path) -> Image:
    # imdecode instead of imread: imread can't open non-ASCII paths on Windows
    # and gives no reason when it fails.
    data = np.frombuffer(path.read_bytes(), dtype=np.uint8)
    image = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if image is None:
        raise ImageLoadError(f"cannot decode {path} as an image")
    return cast(Image, image)  # IMREAD_COLOR always decodes to 8-bit BGR


def _ms_since(start: float) -> float:
    return round((time.perf_counter() - start) * 1000, 3)
