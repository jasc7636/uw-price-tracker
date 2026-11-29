"""Market screen (Purchase / Sell): locate and read its parts.

The city title plate sits at the top left of the header: a single line of white
lettering, followed by a gold "?" icon, above the shopkeeper's speech bubble. It is
found by colour and contour: a chain of white glyph-sized blobs that starts at the
left edge of the header. The search window is the generous part of the screen where
the header is expected; the plate's box comes from the glyphs found, and glyph sizes
and gaps are relative to the image width, never fixed pixel positions.

Item cards are beige panels in a two-column grid between the header and the footer.
They are found by colour and contour (see ``find_cards``); everything inside a card
is measured relative to the card.
"""

import statistics
from dataclasses import dataclass

import cv2
import numpy as np

from uncharted_waters_ocr.ocr import Box, Image, OcrEngine, TextLine
from uncharted_waters_ocr.preprocess import rescale_and_pad

_HEADER_HEIGHT = 0.25
"""The title plate is searched in this top fraction of the image height..."""
_HEADER_WIDTH = 0.75
"""...and this left fraction of its width. The right end of the header holds white
stat numbers (coins, cargo, timer); the chain-gap rule below keeps them out too."""

# White lettering (OpenCV HSV). The speech bubble is beige and also passes, but it
# is one big blob, far larger than a glyph.
_WHITE_LOW, _WHITE_HIGH = (0, 0, 190), (180, 70, 255)

_MIN_GLYPH_HEIGHT, _MAX_GLYPH_HEIGHT = 0.012, 0.06
_MAX_GLYPH_WIDTH = 0.08
"""Glyph-sized blobs, as fractions of the image width (cap height ~0.03 on the test images)."""
_MAX_START_X = 0.08
"""The city name starts this close to the left edge (fraction of the image width)."""
_MAX_GAP = 1.2
"""Letters and words in the name are at most this many glyph heights apart; the "?"
icon isn't white, and the stat numbers further right are well beyond this."""
_MIN_GLYPHS = 2
"""The shortest city name, "Edo", has 3 letters; one stray blob isn't a name."""

CITY_ALLOWLIST = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz .'’"
"""Characters a city name can contain."""


def find_title_plate(image: Image) -> Box | None:
    """The box around the city name on a market screen, in full-image pixels; None if not found."""
    height, width = image.shape[:2]
    region = image[: int(height * _HEADER_HEIGHT), : int(width * _HEADER_WIDTH)]
    hsv = cv2.cvtColor(region, cv2.COLOR_BGR2HSV)
    white = cv2.inRange(hsv, _WHITE_LOW, _WHITE_HIGH)
    count, _, stats, _ = cv2.connectedComponentsWithStats(white, connectivity=8)
    glyphs = [
        Box(int(x), int(y), int(w), int(h))
        for x, y, w, h, _ in stats[1:count]
        if _MIN_GLYPH_HEIGHT * width <= h <= _MAX_GLYPH_HEIGHT * width and w <= _MAX_GLYPH_WIDTH * width
    ]
    # The topmost chain wins: the speech bubble and anything else below come later.
    for start in sorted(glyphs, key=lambda g: g.y):
        if start.x > _MAX_START_X * width:
            continue
        chain = _chain_from(start, glyphs)
        if len(chain) >= _MIN_GLYPHS:
            return _union(chain)
    return None


def read_title_plate(image: Image, plate: Box, engine: OcrEngine) -> TextLine | None:
    """Read the city name inside ``plate`` (as found by ``find_title_plate``)."""
    pad = max(2, plate.height // 3)
    height, width = image.shape[:2]
    top, bottom = max(plate.y - pad, 0), min(plate.y + plate.height + pad, height)
    left, right = max(plate.x - pad, 0), min(plate.x + plate.width + pad, width)
    return engine.read_line(image[top:bottom, left:right], CITY_ALLOWLIST)


def _chain_from(start: Box, glyphs: list[Box]) -> list[Box]:
    """Glyphs to the right of ``start`` on its line, each close to the one before."""
    chain = [start]
    centre, line_height = start.y + start.height / 2, start.height
    right = start.x + start.width
    while True:
        following = [
            g
            for g in glyphs
            if g.x >= start.x
            and g.x + g.width > right
            and g.x - right <= _MAX_GAP * line_height
            and abs(g.y + g.height / 2 - centre) <= line_height / 2
            and g not in chain
        ]
        if not following:
            return chain
        nearest = min(following, key=lambda g: g.x)
        chain.append(nearest)
        right = max(right, nearest.x + nearest.width)


def _union(boxes: list[Box]) -> Box:
    left, top = min(b.x for b in boxes), min(b.y for b in boxes)
    right = max(b.x + b.width for b in boxes)
    bottom = max(b.y + b.height for b in boxes)
    return Box(left, top, right - left, bottom - top)


# --- Item cards ----------------------------------------------------------------------

# The cards' beige (OpenCV HSV). The grid background between them is a dark blue-grey
# (V ~50-70) and the icon squares are dark, so neither passes.
_BEIGE_LOW, _BEIGE_HIGH = (5, 15, 110), (35, 110, 255)

_CLOSE = 0.01
"""Closing kernel, as a fraction of the image width: joins the beige around the lettering."""
_OPEN = 0.035
"""Height of the vertical opening kernel, as a fraction of the image width. It cuts thin
horizontal bridges (the header's bottom rim, footer ornaments) that join neighbouring
cards, but keeps the narrow beige strip beside a card's icon."""

_MIN_CARD_WIDTH, _MAX_CARD_WIDTH = 0.3, 0.6
"""An uncut card's width as a fraction of the image width (0.46 on the test images)."""
_SAME_WIDTH = 0.05
"""Cards of one grid are this close in width (and column edges in position), as a
fraction of the card width."""
_MIN_PIECE_WIDTH = 0.5
"""A card whose icon side is cut off by the header or hidden by a footer ornament shows
only its text side: at least this fraction of the card width, flush with a column's
right edge."""
_PARTIAL_HEIGHT = 0.95
"""A card shorter than this fraction of an uncut card's height is cut off by the header
or the footer."""
_MIN_VISIBLE_HEIGHT = 0.2
"""Less of a card than this fraction of its height can't hold a line of text."""
_MAX_HEIGHT = 1.05
"""Taller than this fraction of an uncut card, a decoration is attached to the card."""

_TEXT_LEFT = 0.39
"""The text area starts right of the icon square, at this fraction of the card width..."""
_TEXT_RIGHT_MARGIN = 0.02
"""...ends this fraction of the card width before its right edge (inside the frame)..."""
_TEXT_VERTICAL_MARGIN = 0.04
"""...and keeps this fraction of the card height clear of the top and bottom frame."""
_TEXT_HEIGHT = 0.11
"""Glyph height of the card's text as a fraction of the card height (23 px on a 213 px card)."""


@dataclass(frozen=True, slots=True)
class CardRegion:
    """Where one item card is, in full-image pixels."""

    box: Box
    """The visible part of the card."""
    text_area: Box
    """Name, price, profit and weight lines: right of the icon, inside the frame."""
    full_height: int
    """Height of an uncut card of this grid; the text size follows from it."""
    partial: bool
    """The card is cut off by the header or the footer."""


def find_cards(image: Image, footer_top: int | None = None) -> list[CardRegion]:
    """Every item card on a market screen, in reading order (rows top to bottom, then left to right).

    ``footer_top`` is the y where the footer starts (the top of the Purchase / Sell
    buttons); cards are cut off there. Uncut cards set the grid: card width, height
    and column edges. Pieces of cards are fitted to that grid.
    """
    width = image.shape[1]
    boxes = _beige_panels(image, footer_top)
    cards = _card_width_boxes(boxes, width)
    if not cards:
        return []
    card_width = statistics.median(b.width for b in cards)
    full_height = round(statistics.median(b.height for b in cards))
    columns = _columns(cards, card_width)
    for box in boxes:
        if box in cards or box.height > _MAX_HEIGHT * full_height:
            continue
        if not _MIN_PIECE_WIDTH * card_width <= box.width < card_width:
            continue
        right = box.x + box.width
        for left, column_right in columns:
            if abs(right - column_right) <= _SAME_WIDTH * card_width:
                cards.append(Box(left, box.y, column_right - left, box.height))
                break

    regions = []
    for box in cards:
        if box.height > _MAX_HEIGHT * full_height:  # keep the top: decorations hang below
            box = Box(box.x, box.y, box.width, full_height)
        if box.height < _MIN_VISIBLE_HEIGHT * full_height:
            continue
        partial = box.height < _PARTIAL_HEIGHT * full_height
        regions.append(CardRegion(box, _text_area(box, full_height), full_height, partial))
    return _reading_order(regions)


def card_text_crop(image: Image, card: CardRegion) -> Image:
    """The card's text area, rescaled and padded for OCR."""
    area = card.text_area
    crop = image[area.y : area.y + area.height, area.x : area.x + area.width]
    return rescale_and_pad(crop, _TEXT_HEIGHT * card.full_height)


def _beige_panels(image: Image, footer_top: int | None) -> list[Box]:
    """Bounding boxes of the solid beige areas: cards, and some of the header."""
    width = image.shape[1]
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    mask = cv2.inRange(hsv, _BEIGE_LOW, _BEIGE_HIGH)
    if footer_top is not None:
        mask[max(footer_top, 0) :] = 0
    close = max(3, round(_CLOSE * width))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (close, close)))
    # Fill the holes the icon square and the lettering leave, so that the opening
    # below can't split a card along them.
    contours = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]
    filled = np.zeros_like(mask)
    cv2.drawContours(filled, contours, -1, 255, cv2.FILLED)
    opening = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(3, round(_OPEN * width))))
    filled = cv2.morphologyEx(filled, cv2.MORPH_OPEN, opening)
    contours = cv2.findContours(filled, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]
    return [Box(*(int(v) for v in cv2.boundingRect(contour))) for contour in contours]


def _card_width_boxes(boxes: list[Box], image_width: int) -> list[Box]:
    """The boxes of card width: the width most boxes in the card range share.

    Other beige panels (the speech bubble) come one at a time; cards come in a grid.
    """
    candidates = [b for b in boxes if _MIN_CARD_WIDTH * image_width <= b.width <= _MAX_CARD_WIDTH * image_width]
    best: list[Box] = []
    for candidate in candidates:
        same = [b for b in candidates if abs(b.width - candidate.width) <= _SAME_WIDTH * candidate.width]
        if len(same) > len(best):
            best = same
    return best


def _columns(cards: list[Box], card_width: float) -> list[tuple[int, int]]:
    """(left, right) of each grid column, from the cards' edges."""
    columns: list[list[Box]] = []
    for card in sorted(cards, key=lambda b: b.x):
        if columns and card.x - columns[-1][0].x <= _SAME_WIDTH * card_width:
            columns[-1].append(card)
        else:
            columns.append([card])
    return [
        (round(statistics.median(b.x for b in column)), round(statistics.median(b.x + b.width for b in column)))
        for column in columns
    ]


def _text_area(card: Box, full_height: int) -> Box:
    left = card.x + round(_TEXT_LEFT * card.width)
    right = card.x + card.width - round(_TEXT_RIGHT_MARGIN * card.width)
    margin = round(_TEXT_VERTICAL_MARGIN * full_height)
    top, bottom = card.y + margin, card.y + card.height - margin
    return Box(left, top, max(right - left, 0), max(bottom - top, 0))


def _reading_order(cards: list[CardRegion]) -> list[CardRegion]:
    """Rows top to bottom (cards whose vertical centres are within half a card), each left to right."""
    rows: list[list[CardRegion]] = []
    for card in sorted(cards, key=lambda c: c.box.y + c.box.height / 2):
        centre = card.box.y + card.box.height / 2
        if rows and abs(centre - (rows[-1][0].box.y + rows[-1][0].box.height / 2)) <= card.full_height / 2:
            rows[-1].append(card)
        else:
            rows.append([card])
    return [card for row in rows for card in sorted(row, key=lambda c: c.box.x)]
