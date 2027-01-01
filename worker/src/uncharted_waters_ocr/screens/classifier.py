"""Decide which screen a screenshot shows: Purchase tab, Sell tab, Products Info popup or unknown.

Computer vision finds candidate regions by colour and shape, at any resolution,
aspect ratio or margin; OCR then confirms their labels:

- Products Info popup: a wide dark-navy title bar reading "Products Info".
- Market screen: two gold buttons side by side near the bottom, reading
  "Purchase" and "Sell". The active tab is the brighter, more saturated one.

The labels are those of the rules file.

All sizes are relative to the image width, never fixed pixel positions.
"""

import logging
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Literal, cast

import cv2
import numpy as np
from rapidfuzz import fuzz

from uncharted_waters_ocr import metrics, tracing
from uncharted_waters_ocr.models import Screen
from uncharted_waters_ocr.ocr import Box, Image, OcrEngine
from uncharted_waters_ocr.rules import Labels
from uncharted_waters_ocr.validation import normalise

log = logging.getLogger(__name__)

# HSV ranges (OpenCV scale: H 0-180, S and V 0-255), measured on the test images.
# Gold: both the active and the dimmer inactive button; the beige cards are far
# less saturated (S ~35-45) and stay out.
_GOLD_LOW, _GOLD_HIGH = (12, 70, 60), (32, 255, 255)
# Navy: the popup title bar. The market's blue-grey grid background is much less
# saturated (S ~40) and stays out.
_NAVY_LOW, _NAVY_HIGH = (100, 60, 35), (130, 255, 115)

_BOTTOM_BAND = 2 / 3
"""Market buttons are searched below this fraction of the image height."""

_LABEL_MIN_SCORE = 75.0
"""Minimum fuzzy-match score (0-100) for OCR text to confirm a label."""

_MIN_VIVIDNESS_GAP = 20.0
"""Below this difference in S + V between the buttons, the active tab is flagged as
uncertain. On the test images the gap is about 70."""

RegionKind = Literal["title_bar", "button"]
Label = Literal["products_info", "purchase", "sell"]
"""Which of the rules' labels a region has. Each is also the name of the screen it stands for."""


@dataclass(frozen=True, slots=True)
class Region:
    """A candidate region the classifier looked at, in full-image pixels."""

    kind: RegionKind
    box: Box
    text: str | None
    """What OCR read in it, if anything."""
    label: Label | None = None
    """The label OCR confirmed it as; None if it was rejected."""
    active: bool = False
    """For a confirmed button: it is the active tab."""

    @property
    def confirmed(self) -> bool:
        return self.label is not None


@dataclass(frozen=True, slots=True)
class Classification:
    """The screen type, the regions that led to it, and warnings about the decision."""

    screen: Screen
    regions: list[Region] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def classify(
    image: Image, labels: Labels, engine: OcrEngine, fallback: OcrEngine | None = None
) -> Classification:
    """Classify one BGR screenshot, using ``engine`` to confirm candidates as one of ``labels``.

    When a gold button pair's labels don't name the market's tabs as ``engine`` reads
    them, ``fallback`` (if given) reads them again: in small recordings Tesseract often
    can't read them. Screens without such a pair are rejected without it.
    """
    hsv = cast(Image, cv2.cvtColor(image, cv2.COLOR_BGR2HSV))

    title_regions = _find_title_bar(image, hsv, labels, engine)
    if any(r.confirmed for r in title_regions):
        return Classification("products_info", title_regions)

    button_regions, button_problem = _find_market_buttons(image, hsv, labels, engine, fallback)
    regions = title_regions + button_regions
    active = next((r.label for r in button_regions if r.active), None)
    if active is not None:
        return Classification(active, regions, [button_problem] if button_problem else [])

    title_problem = _describe_title_failure(title_regions, labels)
    return Classification(
        "unknown",
        regions,
        [f"screen not recognised: {title_problem}; {button_problem}"],
    )


# --- Products Info popup -------------------------------------------------------------


def _find_title_bar(image: Image, hsv: Image, labels: Labels, engine: OcrEngine) -> list[Region]:
    width = image.shape[1]
    mask = cv2.inRange(hsv, _NAVY_LOW, _NAVY_HIGH)
    # Closing fills the gaps the title text and the bar's pattern leave in the mask.
    # The kernel is flat so that the bar doesn't merge with dark content scrolled
    # up underneath it.
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, _kernel(width // 30, 3))
    candidates = []
    for contour in cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
        x, y, w, h = cv2.boundingRect(contour)
        if not (w >= 0.4 * width and 0.03 * width <= h <= 0.2 * width and w / h >= 4):
            continue
        if cv2.contourArea(contour) / (w * h) < 0.5:  # a solid bar, not a sparse texture
            continue
        candidates.append(Box(x, y, w, h))
    candidates.sort(key=lambda b: b.width * b.height, reverse=True)

    regions = []
    for box in candidates[:3]:
        # The gold close button eats into the right end of the navy area, so the
        # detected box can stop short of the title; read on to the image edge.
        bar = Box(box.x, box.y, width - box.x, box.height)
        # A single-line read: full detection would upscale this thin strip many
        # times over and take a second.
        line = engine.read_line(image[bar.y : bar.y + bar.height, bar.x :])
        metrics.record_read(engine.name)
        text = line.text if line else None
        confirmed = text is not None and _score(text, labels.products_info) >= _LABEL_MIN_SCORE
        regions.append(Region("title_bar", bar, text, label="products_info" if confirmed else None))
        if confirmed:
            break
    return regions


def _describe_title_failure(regions: list[Region], labels: Labels) -> str:
    if not regions:
        return f"no {labels.products_info} title bar found"
    return f"no title bar reads {labels.products_info!r} (OCR read {_quote_reads(r.text for r in regions)})"


# --- Market screen -------------------------------------------------------------------


def _find_market_buttons(
    image: Image, hsv: Image, labels: Labels, engine: OcrEngine, fallback: OcrEngine | None = None
) -> tuple[list[Region], str]:
    """Find and confirm the Purchase/Sell buttons; also returns a problem description, or ""."""
    height, width = image.shape[:2]
    top = int(height * _BOTTOM_BAND)
    mask = cv2.inRange(hsv[top:], _GOLD_LOW, _GOLD_HIGH)
    # Opening strips thin gold lines (card borders, ornaments) that would otherwise
    # join the buttons to their surroundings.
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, _kernel(width // 50))
    candidates = []
    for contour in cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
        x, y, w, h = cv2.boundingRect(contour)
        if not (0.15 * width <= w <= 0.5 * width and h >= 0.03 * width and 2 <= w / h <= 6):
            continue
        if cv2.contourArea(contour) / (w * h) < 0.6:
            continue
        candidates.append(Box(x, y + top, w, h))

    pair = _best_pair(candidates)
    if pair is None:
        return [], (
            f"no pair of gold {labels.purchase}/{labels.sell} buttons in the bottom band "
            f"({len(candidates)} button-like candidates)"
        )

    texts = [_read_button(image, box, engine) for box in pair]
    found = _market_labels([_button_label(text, labels) for text in texts])
    reads = f"OCR read {_quote_reads(texts)}"
    if found is None and fallback is not None:
        with tracing.stage("fallback", reads=len(pair)):
            texts = [_read_button(image, box, fallback) for box in pair]
        metrics.record_fallback("button_labels", reads=len(pair))
        found = _market_labels([_button_label(text, labels) for text in texts])
        reads += f"; {fallback.name} read {_quote_reads(texts)}"
    if found is None:
        regions = [Region("button", box, text) for box, text in zip(pair, texts, strict=True)]
        return regions, f"gold button pair found but labels aren't {labels.purchase} + {labels.sell} ({reads})"

    vividness = [_vividness(hsv, box) for box in pair]
    active_index = int(np.argmax(vividness))
    log.debug("buttons %s, vividness %s", found, vividness)
    regions = [
        Region("button", box, text, label=label, active=index == active_index)
        for index, (box, text, label) in enumerate(zip(pair, texts, found, strict=True))
    ]
    problem = ""
    if abs(vividness[0] - vividness[1]) < _MIN_VIVIDNESS_GAP:
        problem = (
            f"active tab uncertain: {labels.purchase} and {labels.sell} buttons look alike "
            f"(saturation + brightness {vividness[0]:.0f} vs {vividness[1]:.0f})"
        )
    return regions, problem


def _best_pair(candidates: list[Box]) -> tuple[Box, Box] | None:
    """The largest two candidates that sit side by side at the same height and size."""
    best: tuple[Box, Box] | None = None
    best_area = 0
    for i, a in enumerate(candidates):
        for b in candidates[i + 1 :]:
            left, right = (a, b) if a.x <= b.x else (b, a)
            if left.x + left.width > right.x:  # overlap horizontally
                continue
            centre_gap = abs((a.y + a.height / 2) - (b.y + b.height / 2))
            if centre_gap > max(a.height, b.height) / 2:
                continue
            if min(a.width, b.width) / max(a.width, b.width) < 0.6:
                continue
            if min(a.height, b.height) / max(a.height, b.height) < 0.6:
                continue
            area = a.width * a.height + b.width * b.height
            if area > best_area:
                best, best_area = (left, right), area
    return best


def _read_button(image: Image, box: Box, engine: OcrEngine) -> str | None:
    # The label sits in the upper part of the button; the decorated point below it
    # only confuses recognition.
    inset_x = box.width // 10
    crop = image[box.y : box.y + box.height * 3 // 4, box.x + inset_x : box.x + box.width - inset_x]
    line = engine.read_line(crop)
    metrics.record_read(engine.name)
    return line.text if line else None


_MARKET_LABELS: tuple[Label, Label] = ("purchase", "sell")
"""The market's buttons, left to right."""


def _market_labels(read: list[Label | None]) -> list[Label] | None:
    """The market's labels of the pair (left, right), or None when it isn't the market's.

    One label read in its place is enough when the other reads as no label at all: in
    small recordings the inactive tab's short label is often unreadable.
    """
    if any(label is not None and label != expected for label, expected in zip(read, _MARKET_LABELS, strict=True)):
        return None
    if all(label is None for label in read):
        return None
    return list(_MARKET_LABELS)


def _button_label(text: str | None, labels: Labels) -> Label | None:
    if text is None:
        return None
    scores: dict[Label, float] = {"purchase": _score(text, labels.purchase), "sell": _score(text, labels.sell)}
    label = max(scores, key=scores.__getitem__)
    return label if scores[label] >= _LABEL_MIN_SCORE else None


def _vividness(hsv: Image, box: Box) -> float:
    """Mean saturation plus mean brightness of the gold pixels in the button."""
    patch = hsv[box.y : box.y + box.height, box.x : box.x + box.width]
    gold = cv2.inRange(patch, _GOLD_LOW, _GOLD_HIGH) > 0
    if not gold.any():
        return 0.0
    pixels = patch[gold]
    return float(pixels[:, 1].mean() + pixels[:, 2].mean())


# --- helpers -------------------------------------------------------------------------


def _score(text: str, expected: str) -> float:
    """How well ``text`` matches ``expected``, 0-100.

    The label is compared with every run of as many whole words in the read, so
    that marks OCR picked up around it (ornaments, the popup's close button) don't
    hide it. Whole words only: part of a label isn't the label, and a longer word
    that contains it ("Sellers") isn't either.
    """
    words, label = normalise(text).split(), normalise(expected)
    size = len(label.split())
    runs = [" ".join(words[i : i + size]) for i in range(max(len(words) - size + 1, 1))]
    return max(float(fuzz.ratio(run, label)) for run in runs)


def _quote_reads(texts: Iterable[str | None]) -> str:
    return ", ".join(repr(text) if text else "nothing" for text in texts)


def _kernel(width: int, height: int | None = None) -> Image:
    """Rectangular structuring element, odd-sized and at least 3 px; square by default."""
    width = max(3, width | 1)
    height = width if height is None else max(3, height | 1)
    return cv2.getStructuringElement(cv2.MORPH_RECT, (width, height))  # type: ignore[return-value]
