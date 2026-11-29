"""Tesseract adapter: one persistent tesserocr API, English LSTM model, binarised input.

Input is binarised by grayscale + Otsu, or for ``white_text`` reads by keeping the white pixels.
"""

import logging
import os

# OpenMP reads its limits when libtesseract starts its first parallel region, so
# they must be set before tesserocr is loaded. OMP_THREAD_LIMIT is what Tesseract
# documents; OMP_NUM_THREADS covers the MSVC runtime of the Windows wheel, which
# only implements OpenMP 2.0.
os.environ["OMP_THREAD_LIMIT"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import cast

import cv2
import numpy as np
import numpy.typing as npt
from tesserocr import OEM, PSM, RIL, PyTessBaseAPI, iterate_level

from uncharted_waters_ocr.ocr.protocol import Box, Image, TextLine

log = logging.getLogger(__name__)

_PADDING = 10
"""White border added around each crop, in pixels. Tesseract misreads glyphs that
touch the image edge."""

_GLYPH_HEIGHT = 32
"""Target median glyph height in pixels. Tesseract's LSTM models read text best at
roughly 30 px; the button labels of a 592 px wide screenshot are about 15 px."""
_MAX_ENLARGEMENT = 4.0
_MIN_GLYPH_AREA = 6
"""Smaller dark specks are noise, not glyphs, and don't count towards the glyph height."""

_WHITE_MAX_SATURATION, _WHITE_MIN_VALUE = 60, 170
"""White lettering (OpenCV HSV) for ``white_text`` reads; the edges of its glyphs are
blended with the background, so the bounds are loose."""


class TesseractEngine:
    def __init__(self, name: str, tessdata_dir: Path) -> None:
        """Load ``eng.traineddata`` from ``tessdata_dir`` once, for the whole run."""
        self._name = name
        # The path is the folder holding the .traineddata file, so that the engine
        # flag, not TESSDATA_PREFIX or a system install, decides which model loads.
        self._api = PyTessBaseAPI(
            path=str(tessdata_dir.resolve()),
            lang="eng",
            oem=OEM.LSTM_ONLY,
            psm=PSM.SINGLE_BLOCK,
        )

    @property
    def name(self) -> str:
        return self._name

    def read_block(self, image: Image) -> list[TextLine]:
        lines = self._recognise(image, PSM.SINGLE_BLOCK, allowlist=None)
        log.debug("read_block: %s", [(line.text, round(line.confidence, 3)) for line in lines])
        return lines

    def read_line(self, image: Image, allowlist: str | None = None, white_text: bool = False) -> TextLine | None:
        lines = self._recognise(image, PSM.SINGLE_LINE, allowlist, white_text)
        text = " ".join(line.text for line in lines)
        if allowlist is not None:
            # The whitelist restricts recognition, but Tesseract still puts spaces
            # between words; filter like the other engines so results compare.
            text = "".join(ch for ch in text if ch in allowlist)
        text = text.strip()
        log.debug("read_line: %r", text)
        if not text:
            return None
        return TextLine(
            text=text,
            box=_union(line.box for line in lines),
            confidence=min(line.confidence for line in lines),
        )

    def _recognise(self, image: Image, psm: PSM, allowlist: str | None, white_text: bool = False) -> list[TextLine]:
        height, width = image.shape[:2]
        if height == 0 or width == 0:
            return []
        prepared = _prepare(image, single_line=psm == PSM.SINGLE_LINE, white_text=white_text)
        binary = prepared.image
        api = self._api
        api.SetPageSegMode(psm)
        # An empty whitelist means every character is allowed.
        api.SetVariable("tessedit_char_whitelist", allowlist or "")
        api.SetImageBytes(binary.tobytes(), binary.shape[1], binary.shape[0], 1, binary.shape[1])
        api.Recognize()

        lines = []
        iterator = api.GetIterator()
        if iterator is None:
            return []
        for line in iterate_level(iterator, RIL.TEXTLINE):
            try:
                text = line.GetUTF8Text(RIL.TEXTLINE).strip()
            except RuntimeError:  # tesserocr's way of saying "no text in this line"
                continue
            bounds = line.BoundingBox(RIL.TEXTLINE)
            if not text or bounds is None:
                continue
            left, top, right, bottom = (int(v) for v in bounds)
            box = prepared.to_crop((left, top, right, bottom), width, height)
            lines.append(TextLine(text=text, box=box, confidence=float(line.Confidence(RIL.TEXTLINE)) / 100))
        return lines


@dataclass(frozen=True, slots=True)
class _Prepared:
    image: Image
    """Binary, dark text on white, padded."""
    scale: float
    """How much the crop was enlarged."""

    def to_crop(self, bounds: tuple[int, int, int, int], width: int, height: int) -> Box:
        """Map (left, top, right, bottom) in the prepared image back to the crop, clipped to it."""
        left, top, right, bottom = bounds
        x0 = max(int((left - _PADDING) / self.scale), 0)
        y0 = max(int((top - _PADDING) / self.scale), 0)
        x1 = min(int(np.ceil((right - _PADDING) / self.scale)), width)
        y1 = min(int(np.ceil((bottom - _PADDING) / self.scale)), height)
        return Box(x0, y0, max(x1 - x0, 0), max(y1 - y0, 0))


def _prepare(image: Image, single_line: bool, white_text: bool = False) -> _Prepared:
    """Binarised (grayscale + Otsu, or white pixels with ``white_text``), dark text on
    white, small text enlarged, clutter removed, padded."""
    source: Image
    binarise: Callable[[Image], Image]
    if white_text and image.ndim == 3:
        # Otsu splits the crop by brightness alone, so a bright picture behind the
        # lettering (bananas, a fish) merges with it; colour tells them apart.
        source, binarise = image, _white_pixels
    else:
        source = cast(Image, cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image)
        binarise = _otsu(source)

    binary = _clear_edge_blobs(binarise(source))
    scale = _enlargement(binary)
    if scale > 1:
        enlarged = cast(Image, cv2.resize(source, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC))
        binary = _clear_edge_blobs(binarise(enlarged))
    if single_line:
        binary = _keep_text_band(binary)
    padded = cv2.copyMakeBorder(binary, _PADDING, _PADDING, _PADDING, _PADDING, cv2.BORDER_CONSTANT, value=255)
    return _Prepared(cast(Image, np.ascontiguousarray(padded)), scale)


def _otsu(gray: Image) -> Callable[[Image], Image]:
    """Binarisation by the Otsu threshold of ``gray``, for it and its enlargement."""
    height, width = gray.shape[:2]
    # Crops carry other things near their edges (rounded button corners, ornaments,
    # the popup's close button), which would pull a whole-crop threshold away from
    # text vs. background. The centre is mostly text and its background.
    centre = gray[height // 4 : height - height // 4, width // 10 : width - width // 10]
    if centre.size == 0:
        centre = gray
    threshold, centre_binary = cv2.threshold(centre, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    # Text covers less area than its background: if most of the centre came out
    # black, the text is light on dark and gets inverted.
    light_text = bool(np.count_nonzero(centre_binary) < centre_binary.size / 2)
    return lambda image: _apply_threshold(image, threshold, light_text)


def _white_pixels(image: Image) -> Image:
    """Dark text (0) on white (255): the unsaturated, bright pixels of a BGR image are text."""
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    text = (hsv[:, :, 1] <= _WHITE_MAX_SATURATION) & (hsv[:, :, 2] >= _WHITE_MIN_VALUE)
    return cast(Image, np.where(text, 0, 255).astype(np.uint8))


def _apply_threshold(gray: Image, threshold: float, light_text: bool) -> Image:
    """Dark text (0) on white (255)."""
    text = gray > threshold if light_text else gray <= threshold
    return cast(Image, np.where(text, 0, 255).astype(np.uint8))


def _glyphs(binary: Image) -> npt.NDArray[np.int32]:
    """Stats rows (x, y, width, height, area) of the dark regions big enough to be glyphs."""
    _, _, stats, _ = cv2.connectedComponentsWithStats(cv2.bitwise_not(binary), connectivity=8)
    return cast(npt.NDArray[np.int32], stats[1:][stats[1:, cv2.CC_STAT_AREA] >= _MIN_GLYPH_AREA])


def _enlargement(binary: Image) -> float:
    """Factor that brings the typical glyph to Tesseract's preferred size; never shrinks."""
    glyphs = _glyphs(binary)
    if glyphs.size == 0:
        return 1.0
    return float(np.clip(_GLYPH_HEIGHT / np.median(glyphs[:, cv2.CC_STAT_HEIGHT]), 1.0, _MAX_ENLARGEMENT))


def _keep_text_band(binary: Image) -> Image:
    """Whiten everything above and below the band the line's glyphs occupy.

    Specks of the background below or above a single line pull Tesseract's
    baseline off. Small marks inside the band (decimal points) stay.
    """
    glyphs = _glyphs(binary)
    if glyphs.size == 0:
        return binary
    heights = glyphs[:, cv2.CC_STAT_HEIGHT]
    median = float(np.median(heights))
    tall = glyphs[heights >= median / 2]
    top = int(tall[:, cv2.CC_STAT_TOP].min())
    bottom = int((tall[:, cv2.CC_STAT_TOP] + tall[:, cv2.CC_STAT_HEIGHT]).max())
    margin = max(1, int(median * 0.15))
    banded = binary.copy()
    banded[: max(top - margin, 0)] = 255
    banded[bottom + margin :] = 255
    return banded


def _clear_edge_blobs(binary: Image) -> Image:
    """Whiten dark connected regions that touch the crop's edge.

    They are the surroundings the crop cut into, not text: the crops put text
    inside, with a margin.
    """
    count, labels = cv2.connectedComponents(cv2.bitwise_not(binary), connectivity=8)
    if count <= 1:
        return binary
    edge_labels = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    edge_labels = edge_labels[edge_labels != 0]
    cleared = binary.copy()
    cleared[np.isin(labels, edge_labels)] = 255
    return cleared


def _union(boxes: Iterable[Box]) -> Box:
    boxes = list(boxes)
    left = min(b.x for b in boxes)
    top = min(b.y for b in boxes)
    right = max(b.x + b.width for b in boxes)
    bottom = max(b.y + b.height for b in boxes)
    return Box(left, top, right - left, bottom - top)
