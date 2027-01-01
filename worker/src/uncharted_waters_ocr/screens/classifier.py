"""Decide which screen a screenshot shows: Purchase tab, Sell tab, Products Info popup or unknown.

Computer vision finds candidate regions by colour and shape, at any resolution,
aspect ratio or margin; OCR then confirms their labels:

- Products Info popup: a wide dark-navy title bar reading "Products Info".
- Market screen: two gold buttons side by side near the bottom, reading
  "Purchase" and "Sell". The active tab is the brighter, more saturated one.

The labels are those of every language in the rules file. Which language it is isn't decided
here: similar titles and equal buttons can fit several.

All sizes are relative to the image width, never fixed pixel positions.
"""

import logging
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Literal, cast

import cv2
import numpy as np
from rapidfuzz import fuzz

from uncharted_waters_ocr import metrics, tracing
from uncharted_waters_ocr.models import Screen
from uncharted_waters_ocr.ocr import Box, Image, OcrEngine
from uncharted_waters_ocr.rules import Labels
from uncharted_waters_ocr.text import normalise

log = logging.getLogger(__name__)

# HSV ranges (OpenCV scale: H 0-180, S and V 0-255), measured on the test images.
# Gold: both the active and the dimmer inactive button; the beige cards are far
# less saturated (S ~35-45) and stay out.
_GOLD_LOW, _GOLD_HIGH = (12, 70, 60), (32, 255, 255)
# Navy: the popup title bar. The market's blue-grey grid background is much less
# saturated (S ~40) and stays out.
_NAVY_LOW, _NAVY_HIGH = (100, 60, 35), (130, 255, 115)

_MIN_BAR_RUN = 0.25
"""Narrower navy parts than this fraction of the image width don't belong to the title bar. It is at
least 0.56 wide. What can be seen below it of a building or a player's portrait is at most 0.1 wide."""

_BAR_MARGIN = 0.002
"""The title bar is read with this much above and below it (fraction of the image width). Of 1566
examples, Tesseract then read nothing known in 12, without it in 28, and with 0.01 in 29."""

_BOTTOM_BAND = 2 / 3
"""Market buttons are searched below this fraction of the image height."""

_LABEL_MIN_SCORE = 75.0
"""Minimum fuzzy-match score (0-100) for OCR text to confirm a label."""

_MIN_LABEL_LETTERS = 3
"""Fewer letters than these are no label. Two stray ones would fit the Turkish "Sat" well enough."""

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
    image: Image, languages: Sequence[Labels], engine: OcrEngine, fallback: OcrEngine | None = None
) -> Classification:
    """Classify one BGR screenshot, using ``engine`` to confirm candidates as a label of one of ``languages``.

    When ``engine`` reads no known title in any candidate for the popup's title bar, or a gold
    button pair's labels don't name the market's tabs, ``fallback`` (if given) reads them again:
    Tesseract sometimes reads nothing in a title bar, and often can't read the buttons of small
    recordings. Screens without such a candidate are rejected without it.
    """
    hsv = cast(Image, cv2.cvtColor(image, cv2.COLOR_BGR2HSV))

    title_regions, title_problem = _find_title_bar(image, hsv, languages, engine, fallback)
    if any(r.confirmed for r in title_regions):
        return Classification("products_info", title_regions)

    button_regions, button_problem = _find_market_buttons(image, hsv, languages, engine, fallback)
    regions = title_regions + button_regions
    active = next((r.label for r in button_regions if r.active), None)
    if active is not None:
        return Classification(active, regions, [button_problem] if button_problem else [])

    return Classification(
        "unknown",
        regions,
        [f"screen not recognised: {title_problem}; {button_problem}"],
    )


def label_fits(classification: Classification, labels: Labels) -> dict[str, float]:
    """The score (0-100) of each label by which the screen was recognised that fits ``labels`` too."""
    scores = {
        region.label: _score(region.text, getattr(labels, region.label))
        for region in classification.regions
        if region.label is not None and region.text is not None
    }
    return {label: score for label, score in scores.items() if score >= _LABEL_MIN_SCORE}


# --- Products Info popup -------------------------------------------------------------


def _find_title_bar(
    image: Image, hsv: Image, languages: Sequence[Labels], engine: OcrEngine, fallback: OcrEngine | None = None
) -> tuple[list[Region], str]:
    """Find and confirm the popup's title bar; also returns a problem description, or ""."""
    width = image.shape[1]
    mask = cv2.inRange(hsv, _NAVY_LOW, _NAVY_HIGH)
    # Closing fills the gaps the title text and the bar's pattern leave in the mask.
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, _kernel(width // 30, 3))
    # Opening cuts off dark content that has scrolled up to the bar: buildings and portraits. It
    # takes long, and each row is opened on its own, so rows with too little navy are left out.
    run = int(_MIN_BAR_RUN * width)
    rows = np.count_nonzero(mask, axis=1) >= run
    opened = np.zeros_like(mask)
    if rows.any():
        opened[rows] = cv2.morphologyEx(mask[rows], cv2.MORPH_OPEN, np.ones((1, run), np.uint8))
    # It also cuts through the bar along dark lines, such as the one above its lower rim. Closing
    # them keeps the whole bar, whose lower edge is where the list starts.
    mask = cv2.morphologyEx(opened, cv2.MORPH_CLOSE, _kernel(1, width // 100))
    candidates = []
    for contour in cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
        x, y, w, h = cv2.boundingRect(contour)
        if not (w >= 0.4 * width and 0.03 * width <= h <= 0.2 * width and w / h >= 4):
            continue
        if cv2.contourArea(contour) / (w * h) < 0.5:  # a solid bar, not a sparse texture
            continue
        candidates.append(Box(x, y, w, h))
    candidates.sort(key=lambda b: b.width * b.height, reverse=True)

    if not candidates:
        return [], "no Products Info title bar found"

    # The gold close button eats into the right end of the navy area, so the
    # detected box can stop short of the title; read on to the image edge.
    bars = [Box(box.x, box.y, width - box.x, box.height) for box in candidates[:3]]
    regions: list[Region] = []
    for bar in bars:
        regions.append(_read_title(image, bar, languages, engine))
        if regions[-1].confirmed:
            return regions, ""
    reads = f"OCR read {_quote_reads(r.text for r in regions)}"
    if fallback is not None:
        for i, bar in enumerate(bars):
            with tracing.stage("fallback", reads=1):
                regions[i] = _read_title(image, bar, languages, fallback)
            metrics.record_fallback("title_bar")
            if regions[i].confirmed:
                return regions, ""
        reads += f"; {fallback.name} read {_quote_reads(r.text for r in regions)}"
    return regions, f"no title bar reads as Products Info in any language ({reads})"


def _read_title(image: Image, bar: Box, languages: Sequence[Labels], engine: OcrEngine) -> Region:
    # A single-line read: full detection would upscale this thin strip many
    # times over and take a second.
    margin = round(_BAR_MARGIN * image.shape[1])
    line = engine.read_line(image[max(bar.y - margin, 0) : bar.y + bar.height + margin, bar.x :])
    metrics.record_read(engine.name)
    text = line.text if line else None
    confirmed = text is not None and any(_score(text, labels.products_info) >= _LABEL_MIN_SCORE for labels in languages)
    return Region("title_bar", bar, text, label="products_info" if confirmed else None)


# --- Market screen -------------------------------------------------------------------


def _find_market_buttons(
    image: Image, hsv: Image, languages: Sequence[Labels], engine: OcrEngine, fallback: OcrEngine | None = None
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
            "no pair of gold Purchase/Sell buttons in the bottom band "
            f"({len(candidates)} button-like candidates)"
        )

    texts = [_read_button(image, box, engine) for box in pair]
    found = _are_the_markets(texts, languages)
    reads = f"OCR read {_quote_reads(texts)}"
    if not found and fallback is not None:
        with tracing.stage("fallback", reads=len(pair)):
            texts = [_read_button(image, box, fallback) for box in pair]
        metrics.record_fallback("button_labels", reads=len(pair))
        found = _are_the_markets(texts, languages)
        reads += f"; {fallback.name} read {_quote_reads(texts)}"
    if not found:
        regions = [Region("button", box, text) for box, text in zip(pair, texts, strict=True)]
        return regions, f"gold button pair found but labels aren't Purchase + Sell in any language ({reads})"

    vividness = [_vividness(hsv, box) for box in pair]
    active_index = int(np.argmax(vividness))
    log.debug("buttons %s, vividness %s", texts, vividness)
    regions = [
        Region("button", box, text, label=label, active=index == active_index)
        for index, (box, text, label) in enumerate(zip(pair, texts, _MARKET_LABELS, strict=True))
    ]
    problem = ""
    if abs(vividness[0] - vividness[1]) < _MIN_VIVIDNESS_GAP:
        problem = (
            "active tab uncertain: Purchase and Sell buttons look alike "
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


def _are_the_markets(texts: Sequence[str | None], languages: Sequence[Labels]) -> bool:
    """The pair of buttons that read ``texts`` (left, right) is the market's.

    Both labels have to fit the same language. One in its place is enough when the other reads
    as no label of any language: in small recordings the inactive tab's short label is often
    unreadable.
    """
    left, right = ([_button_label(text, labels) for labels in languages] for text in texts)
    if _MARKET_LABELS in zip(left, right, strict=True):
        return True
    if any(left) and any(right):
        return False
    return _MARKET_LABELS[0] in left or _MARKET_LABELS[1] in right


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
    that contains it ("Sellers") isn't either. Runs with too few letters score 0.
    """
    words, label = normalise(text).split(), normalise(expected)
    size = len(label.split())
    runs = [" ".join(words[i : i + size]) for i in range(max(len(words) - size + 1, 1))]
    return max(
        (float(fuzz.ratio(run, label)) for run in runs if sum(ch.isalpha() for ch in run) >= _MIN_LABEL_LETTERS),
        default=0.0,
    )


def _quote_reads(texts: Iterable[str | None]) -> str:
    return ", ".join(repr(text) if text else "nothing" for text in texts)


def _kernel(width: int, height: int | None = None) -> Image:
    """Rectangular structuring element, odd-sized and at least 3 px; square by default."""
    width = max(3, width | 1)
    height = width if height is None else max(3, height | 1)
    return cv2.getStructuringElement(cv2.MORPH_RECT, (width, height))  # type: ignore[return-value]
