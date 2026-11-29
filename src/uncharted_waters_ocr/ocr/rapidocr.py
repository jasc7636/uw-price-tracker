"""RapidOCR adapter: PP-OCRv5 mobile detection, English recognition, no angle classifier."""

import logging
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from rapidocr import LangDet, LangRec, ModelType, OCRVersion, RapidOCR

from uncharted_waters_ocr.ocr.protocol import Box, Image, TextLine

log = logging.getLogger(__name__)


class RapidOcrEngine:
    name = "rapidocr"

    def __init__(self, det_model: Path, rec_model: Path) -> None:
        """Load the detection and recognition models from the given files.

        Explicit model paths keep RapidOCR from downloading anything: given only a
        model folder, it fetches missing models at first use.
        """
        self._ocr = RapidOCR(
            params={
                "Global.use_cls": False,
                "Global.log_level": "error",  # an empty crop is not worth a warning
                "Det.model_path": str(det_model),
                "Det.ocr_version": OCRVersion.PPOCRV5,
                "Det.model_type": ModelType.MOBILE,
                "Det.lang_type": LangDet.MULTI,
                # By default detection first enlarges every input to a short side of
                # 736 px, which makes a card's text area 3x larger and detection 2-3x
                # slower. The shared preprocess step already scales crops to a fixed
                # text height, so the input is only rounded to RapidOCR's 32 px grid.
                "Det.limit_type": "min",
                "Det.limit_side_len": 32,
                "Rec.ocr_version": OCRVersion.PPOCRV5,
                "Rec.model_type": ModelType.MOBILE,
                "Rec.lang_type": LangRec.EN,
                "Rec.model_path": str(rec_model),
                "EngineConfig.onnxruntime.intra_op_num_threads": 1,
                "EngineConfig.onnxruntime.inter_op_num_threads": 1,
            }
        )
        # RapidOCR loads its models lazily; force the load now so that it is paid
        # once at start-up and not inside the first image's timings.
        self.read_block(_warm_up_image())

    def read_block(self, image: Image) -> list[TextLine]:
        # Every call passes use_det/use_cls/use_rec explicitly: RapidOCR stores
        # them on the instance, so a previous read_line would otherwise leak in.
        detected: Any = self._ocr(image, use_det=True, use_cls=False, use_rec=True)
        if detected.txts is None or detected.boxes is None:
            return []
        height, width = image.shape[:2]
        # RapidOCR already returns lines in reading order (rows with a tolerance).
        lines = [
            TextLine(text=text, box=_bounding_box(quad, width, height), confidence=float(score))
            for quad, text, score in zip(detected.boxes, detected.txts, detected.scores, strict=True)
        ]
        log.debug("read_block: %s", [(line.text, round(line.confidence, 3)) for line in lines])
        return lines

    def read_line(self, image: Image, allowlist: str | None = None, white_text: bool = False) -> TextLine | None:
        # white_text is ignored: the recogniser reads colour input, and keeping only
        # the white made it lose digits that the picture overlaps (scored on the stock).
        recognised: Any = self._ocr(image, use_det=False, use_cls=False, use_rec=True)
        if not recognised.txts:
            return None
        text = str(recognised.txts[0])
        if allowlist is not None:
            text = "".join(ch for ch in text if ch in allowlist)
        text = text.strip()
        log.debug("read_line: %r (raw %r)", text, recognised.txts[0])
        if not text:
            return None
        height, width = image.shape[:2]
        return TextLine(text=text, box=Box(0, 0, width, height), confidence=float(recognised.scores[0]))


def _warm_up_image() -> Image:
    image = np.full((64, 240, 3), 255, dtype=np.uint8)
    cv2.putText(image, "Warm up", (10, 45), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (0, 0, 0), 2)
    return image


def _bounding_box(quad: Any, image_width: int, image_height: int) -> Box:
    """Axis-aligned box around a detected quadrilateral, clipped to the image."""
    points = np.asarray(quad, dtype=np.float64)
    x0, y0 = np.floor(points.min(axis=0))
    x1, y1 = np.ceil(points.max(axis=0))
    left, top = max(int(x0), 0), max(int(y0), 0)
    right, bottom = min(int(x1), image_width), min(int(y1), image_height)
    return Box(left, top, right - left, bottom - top)
