"""Shared preprocessing: every crop reaches the OCR engine with its text at one height.

Screenshots come at different resolutions, so the same card's text is 20 px tall on
one and 30 px on another. The caller knows the text height from the detected card
or row it cropped; this step rescales the crop so that height becomes
``TARGET_TEXT_HEIGHT`` and pads it, so that text never touches the edge.
Engine-specific preprocessing (binarisation and the like) stays inside each adapter.
"""

from typing import cast

import cv2

from uncharted_waters_ocr.ocr import Image

TARGET_TEXT_HEIGHT = 32
"""Glyph height (capitals and ascenders) in pixels that crops are rescaled to.

Both engines read text of about 30 px best: RapidOCR's recogniser works on 48 px
high line images, Tesseract's LSTM models on ~30 px glyphs."""

_PADDING = 0.5
"""Border added on every side, as a fraction of ``TARGET_TEXT_HEIGHT``."""


def rescale_and_pad(crop: Image, text_height: float) -> Image:
    """``crop`` scaled so that text ``text_height`` px tall becomes ``TARGET_TEXT_HEIGHT``, then padded.

    The border repeats the crop's edge pixels. Clutter the crop cut into (a frame
    ornament, a half-visible line) thus still touches the edge, where adapters
    recognise it as surroundings and not text; a plain border would wrap it inside.
    """
    if crop.size == 0 or text_height <= 0:
        return crop
    scale = TARGET_TEXT_HEIGHT / text_height
    if abs(scale - 1) > 0.05:
        interpolation = cv2.INTER_CUBIC if scale > 1 else cv2.INTER_AREA
        crop = cast(Image, cv2.resize(crop, None, fx=scale, fy=scale, interpolation=interpolation))
    pad = round(TARGET_TEXT_HEIGHT * _PADDING)
    return cast(Image, cv2.copyMakeBorder(crop, pad, pad, pad, pad, cv2.BORDER_REPLICATE))
