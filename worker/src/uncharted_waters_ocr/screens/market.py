"""Market screen (Purchase / Sell): locate and read its parts.

The city title plate sits at the top left of the header: a single line of white
lettering, followed by a gold "?" icon, above the shopkeeper's speech bubble. It is
found by colour and contour: a chain of white glyph-sized blobs that starts at the
left edge of the header. The search window is the generous part of the screen where
the header is expected; the plate's box comes from the glyphs found, and glyph sizes
and gaps are relative to the image width, never fixed pixel positions. Where the letters are
too dim to be found, the name can be read in a wider strip instead (see ``title_strip``).

Item cards are beige panels in a two-column grid between the header and the footer.
They are found by colour and contour (see ``find_cards``); everything inside a card
is measured relative to the card.

Each card has a dark icon square on its left. On the Purchase tab the bottom strip
of the square shows the stock in white ("598", "45.812K") or "Sold out" in red. The
square is found by colour and contour in the uncut cards; cards cut off by the header
or footer get it from the grid, placed from their uncut edge. The strip is measured
relative to the square. The compass at the bottom left of the screen can lie on top of it.
"""

import statistics
from dataclasses import dataclass, replace
from typing import Any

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

# Where the title usually is, as fractions of the image width, for when its letters weren't found.
_TITLE_TOP, _TITLE_BOTTOM = 0.04, 0.18
"""The title's letters lie between 0.05 and 0.165. How high depends on the phone's status bar."""
_TITLE_RIGHT = 0.65
"""The icons of the numbers on the right start at 0.68."""
_TITLE_TEXT_HEIGHT = 0.03
"""Glyph height of the capitals."""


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


def read_title_plate(image: Image, plate: Box, engine: OcrEngine, characters: str) -> TextLine | None:
    """Read the city name inside ``plate`` (as found by ``find_title_plate``), which has only ``characters``.

    The name starts at the screen's left edge, so it's read from there: in small or
    compressed images the first letters may not be bright enough to be found as glyphs,
    and ``plate`` then starts at a later letter.
    """
    pad = max(2, plate.height // 3)
    height, width = image.shape[:2]
    top, bottom = max(plate.y - pad, 0), min(plate.y + plate.height + pad, height)
    left, right = 0, min(plate.x + plate.width + pad, width)
    return engine.read_line(image[top:bottom, left:right], characters)


def title_strip(image: Image) -> Box:
    """Where the city name usually is on a market screen: from the left edge up to the numbers on the right."""
    width = image.shape[1]
    top = int(_TITLE_TOP * width)
    return Box(0, top, int(_TITLE_RIGHT * width), int(_TITLE_BOTTOM * width) - top)


def read_title_strip(image: Image, engine: OcrEngine, characters: str) -> list[TextLine]:
    """Every line in the ``title_strip`` that starts at the left edge, top to bottom, with only ``characters``.

    One of them is the city name. Others can be the phone's status bar above it, or the speech
    bubble below. The engine may find the words of a name one by one, so those of a row are joined.
    """
    crop = rescale_and_pad(_crop(image, title_strip(image)), _TITLE_TEXT_HEIGHT * image.shape[1])
    max_x = _MAX_START_X / _TITLE_RIGHT * crop.shape[1]
    found = engine.read_block(crop)
    lines = []
    for start in sorted((line for line in found if line.box.x <= max_x), key=lambda line: line.box.y):
        middle = start.box.y + start.box.height / 2
        row = [line for line in found if line.box.y <= middle <= line.box.y + line.box.height]
        row.sort(key=lambda line: line.box.x)
        text = "".join(ch for ch in " ".join(line.text for line in row) if ch in characters).strip()
        if text:
            lines.append(TextLine(text, _union([line.box for line in row]), min(line.confidence for line in row)))
    return lines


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

# The icon square, inside an uncut card.
_ICON_SEARCH_WIDTH = 0.5
"""The icon square lies in this left fraction of the card width."""
_ICON_MAX_VALUE = 140
"""The square's background is darker than this (HSV value; ~60-125, the beige ~160-185)."""
_ICON_MIN_SIDE = 0.5
"""The square's side is at least this fraction of the card height (0.77 on the test images)."""
_ICON_SQUARENESS = 0.1
"""Width and height of the square differ by at most this fraction of its side..."""
_ICON_MIN_FILL = 0.9
"""...and its dark area fills at least this fraction of its bounding box. The picture
inside is bright, but the dark background around it keeps the outline closed."""

# The stock strip, as fractions of the icon square's side.
_STRIP_TOP, _STRIP_BOTTOM = 0.72, 0.93
"""The stock's digits sit at 0.75-0.87 of the side, from the top. Starting the strip
closer to them keeps the picture's lower edge out; padding would smear it into stripes
that Tesseract reads as characters."""
_DIGITS_BOTTOM = 0.88
"""A strip is cut off by the footer if this height isn't visible. Below it is only the strip's margin,
which a footer found a few pixels too high would hide, as in small recordings."""
_STRIP_SIDE_MARGIN = 0.04
"""Left and right, inside the square's frame."""
_STOCK_TEXT_HEIGHT = 0.13
"""Glyph height of the stock's digits (21 px on a 163 px square)."""

# "Sold out" is red (OpenCV HSV, hue wraps around 0), and so are parts of some pictures
# (meat, medicine, peanuts). What tells them apart is the place: the label and the stock
# are right-aligned on a dark band, which has the same width behind every text and fades
# in from the left. At the strip's right end it leaves at most about a third of the
# picture's brightness, so that only lettering can be as bright as the minimum here.
_LABEL_WIDTH = 0.3
"""The label is looked for in this right fraction of the strip; the shortest one
(Turkish "Tümü") is half as wide as the strip..."""
_LABEL_TOP, _LABEL_BOTTOM = 0.4, 0.9
"""...and between these fractions of its height, where the lower part of the letters is.
When something floats over a card's edge, the strip can sit a few pixels too high, and its
upper rows then show the picture above the band."""
_RED_HUE_MAX, _RED_HUE_MIN = 10, 170
_RED_MIN_SATURATION, _RED_MIN_VALUE = 100, 100
"""Low enough for the thin letters in small, compressed recordings, which are darker and duller."""
_SOLD_OUT_RED = 0.04
"""At least this fraction of red pixels there says "Sold out" (see "Sold out" in the README
for what was measured)."""

# The compass, a round button with a golden ring that lies on top of the cards at the bottom left.
# Everything is a fraction of the image width, measured on all tracked images.
_COMPASS_X = 0.070
"""Its centre, from the left edge..."""
_COMPASS_MIN_Y, _COMPASS_MAX_Y = 0.020, 0.055
"""...and from the footer's top, downwards: 0.031 to 0.043. The footer is found a few pixels too high
in small images, so the exact height is where the ring is."""
_COMPASS_RADIUS = 0.066
"""With its ring. The ornaments around it don't reach the icons."""
_COMPASS_RING, _COMPASS_DISC = 0.063, 0.052
"""Radius of a circle on the ring, and of one on the dark disc inside it."""
_COMPASS_RIGHT, _COMPASS_ABOVE, _COMPASS_BELOW = 0.15, 0.05, 0.13
"""The part of the image that has the compass: from the left edge, and around the footer's top."""

STOCK_ALLOWLIST = "0123456789.KM"
"""Characters the stock on the icon can contain."""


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
    stock_strip: Box | None = None
    """The bottom strip of the icon square, where the stock (Purchase tab) is shown; None
    when it is cut off or no icon square was found in the grid."""
    under_compass: bool = False
    """The compass reaches the digits of the stock, which may be cut off as well."""


@dataclass(frozen=True, slots=True)
class _Circle:
    """A circle in full-image pixels."""

    x: float
    y: float
    radius: float

    def overlaps(self, box: Box) -> bool:
        """A part of ``box`` is inside."""
        nearest_x = min(max(self.x, box.x), box.x + box.width)
        nearest_y = min(max(self.y, box.y), box.y + box.height)
        return (nearest_x - self.x) ** 2 + (nearest_y - self.y) ** 2 < self.radius**2


@dataclass(frozen=True, slots=True)
class _IconPlacement:
    """Where the icon square sits in an uncut card of the grid, from the card's top left."""

    dx: int
    dy: int
    side: int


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

    uncut = [region.box for region in regions if not region.partial]
    icon = _icon_placement(image, uncut)
    if icon is not None:
        grid_top = min(box.y for box in uncut)
        compass = None if footer_top is None else _find_compass(image, footer_top)
        regions = [_with_stock_strip(region, icon, grid_top, compass) for region in regions]
    return _reading_order(regions)


def card_text_crop(image: Image, card: CardRegion) -> Image:
    """The card's text area, rescaled and padded for OCR."""
    return rescale_and_pad(_crop(image, card.text_area), _TEXT_HEIGHT * card.full_height)


_MIN_NOTICE_GLYPHS = 4
"""A notice says "<good>+<amount>": at least "Tin+1" plus the sign; stock numbers are shorter
than a notice but can be as long, so it's where the line is that tells them apart."""
# The band behind a notice's line, in heights of its line: the good's picture is left of it.
_NOTICE_PAD_LEFT, _NOTICE_PAD_RIGHT, _NOTICE_PAD_Y = 2.5, 0.5, 0.6


def find_notices(image: Image, cards: list[CardRegion]) -> list[Box]:
    """The notices floating over the card grid, as the boxes of their bands.

    After a purchase the game shows "<good>+<amount>" in white on a dark translucent band
    for a moment, wherever it has floated up to. The grid's only other white lines are the
    stock numbers inside the icon squares, and the white of a good's picture; a notice's
    line reaches beyond the icons, into a card's text area or the gaps between cards.
    """
    if not cards:
        return []
    height, width = image.shape[:2]
    top = min(card.box.y for card in cards)
    bottom = max(card.box.y + card.box.height for card in cards)
    hsv = cv2.cvtColor(image[top:bottom], cv2.COLOR_BGR2HSV)
    white = cv2.inRange(hsv, _WHITE_LOW, _WHITE_HIGH)
    count, _, stats, _ = cv2.connectedComponentsWithStats(white, connectivity=8)
    glyphs = [
        Box(int(x), int(y) + top, int(w), int(h))
        for x, y, w, h, _ in stats[1:count]
        if _MIN_GLYPH_HEIGHT * width <= h <= _MAX_GLYPH_HEIGHT * width and w <= _MAX_GLYPH_WIDTH * width
    ]
    icons = [_icon_column(card) for card in cards]
    notices: list[Box] = []
    for start in sorted(glyphs, key=lambda g: g.x):
        if any(_overlaps(start, notice) for notice in notices):
            continue
        chain = _chain_from(start, glyphs)
        if len(chain) < _MIN_NOTICE_GLYPHS:
            continue
        line = _union(chain)
        if any(_inside(line, icon) for icon in icons):
            continue
        h = line.height
        left = max(line.x - round(_NOTICE_PAD_LEFT * h), 0)
        right = min(line.x + line.width + round(_NOTICE_PAD_RIGHT * h), width)
        y0, y1 = max(line.y - round(_NOTICE_PAD_Y * h), 0), min(line.y + h + round(_NOTICE_PAD_Y * h), height)
        notices.append(Box(left, y0, right - left, y1 - y0))
    return notices


def covered(box: Box, notices: list[Box]) -> bool:
    """``box`` overlaps one of ``notices``."""
    return any(_overlaps(box, notice) for notice in notices)


def _icon_column(card: CardRegion) -> Box:
    """The card's part left of its text area: the icon square and the frame around it."""
    return Box(card.box.x, card.box.y, max(card.text_area.x - card.box.x, 0), card.box.height)


def _overlaps(a: Box, b: Box) -> bool:
    return a.x < b.x + b.width and b.x < a.x + a.width and a.y < b.y + b.height and b.y < a.y + a.height


def _inside(inner: Box, outer: Box) -> bool:
    return (
        outer.x <= inner.x
        and inner.x + inner.width <= outer.x + outer.width
        and outer.y <= inner.y
        and inner.y + inner.height <= outer.y + outer.height
    )


def is_sold_out(image: Image, strip: Box) -> bool:
    """The stock strip (see ``CardRegion.stock_strip``) says "Sold out": there is red lettering at its right end."""
    crop = _crop(image, strip)
    if crop.size == 0:
        return False
    height, width = crop.shape[:2]
    label = crop[round(_LABEL_TOP * height) : round(_LABEL_BOTTOM * height), round((1 - _LABEL_WIDTH) * width) :]
    if label.size == 0:
        return False
    hue, saturation, value = cv2.split(cv2.cvtColor(label, cv2.COLOR_BGR2HSV))
    red = (
        ((hue <= _RED_HUE_MAX) | (hue >= _RED_HUE_MIN))
        & (saturation >= _RED_MIN_SATURATION)
        & (value >= _RED_MIN_VALUE)
    )
    return float(red.mean()) >= _SOLD_OUT_RED


def read_stock_strip(image: Image, strip: Box, engine: OcrEngine) -> TextLine | None:
    """Read the stock in the strip (see ``CardRegion.stock_strip``), as text."""
    text_height = _STOCK_TEXT_HEIGHT / (_STRIP_BOTTOM - _STRIP_TOP) * strip.height
    return engine.read_line(rescale_and_pad(_crop(image, strip), text_height), STOCK_ALLOWLIST, white_text=True)


def _crop(image: Image, box: Box) -> Image:
    return image[box.y : box.y + box.height, box.x : box.x + box.width]


def _icon_placement(image: Image, uncut: list[Box]) -> _IconPlacement | None:
    """The icon square's place in the grid's cards: the median over the uncut cards."""
    found = [(card, icon) for card in uncut if (icon := _find_icon(image, card)) is not None]
    if not found:
        return None
    return _IconPlacement(
        dx=round(statistics.median(icon.x - card.x for card, icon in found)),
        dy=round(statistics.median(icon.y - card.y for card, icon in found)),
        side=round(statistics.median((icon.width + icon.height) / 2 for _, icon in found)),
    )


def _find_icon(image: Image, card: Box) -> Box | None:
    """The dark icon square inside an uncut card, in full-image pixels; None if it isn't clear."""
    left = image[card.y : card.y + card.height, card.x : card.x + round(_ICON_SEARCH_WIDTH * card.width)]
    if left.size == 0:
        return None
    dark = (cv2.cvtColor(left, cv2.COLOR_BGR2HSV)[:, :, 2] < _ICON_MAX_VALUE).astype(np.uint8)
    contours = cv2.findContours(dark, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]
    if not contours:
        return None
    outline = max(contours, key=cv2.contourArea)
    x, y, w, h = (int(v) for v in cv2.boundingRect(outline))
    if (
        min(w, h) < _ICON_MIN_SIDE * card.height
        or abs(w - h) > _ICON_SQUARENESS * max(w, h)
        or cv2.contourArea(outline) < _ICON_MIN_FILL * w * h
    ):
        return None
    return Box(card.x + x, card.y + y, w, h)


def _with_stock_strip(card: CardRegion, icon: _IconPlacement, grid_top: int, compass: _Circle | None) -> CardRegion:
    """``card`` with its stock strip, unless the card's cut hides that, and with whether the compass covers it."""
    strip = _stock_strip(card, icon, grid_top)
    digits = replace(strip, height=round((_DIGITS_BOTTOM - _STRIP_TOP) * icon.side))
    cut_off = digits.y < card.box.y or digits.y + digits.height > card.box.y + card.box.height
    under_compass = compass is not None and compass.overlaps(digits)
    return replace(card, stock_strip=None if cut_off else strip, under_compass=under_compass)


def _find_compass(image: Image, footer_top: int) -> _Circle:
    """The compass, which every market screen has: where its golden ring stands out most from its dark disc."""
    width = image.shape[1]
    top = max(footer_top - round(_COMPASS_ABOVE * width), 0)
    corner = image[top : footer_top + round(_COMPASS_BELOW * width), : round(_COMPASS_RIGHT * width)]
    yellowness = cv2.cvtColor(corner, cv2.COLOR_BGR2LAB)[:, :, 2].astype(np.float32)
    x = _COMPASS_X * width
    heights = np.arange(footer_top + _COMPASS_MIN_Y * width, footer_top + _COMPASS_MAX_Y * width, 0.5)
    angles = np.linspace(0, 2 * np.pi, 180, endpoint=False)

    def on_circle(radius: float) -> np.ndarray[Any, Any]:
        """Mean yellowness on a circle of ``radius`` around each of ``heights``."""
        xs = np.tile(x + radius * width * np.cos(angles), (len(heights), 1))
        ys = heights[:, np.newaxis] - top + radius * width * np.sin(angles)
        points = xs.astype(np.float32), ys.astype(np.float32)
        return cv2.remap(yellowness, *points, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).mean(axis=1)

    best = int(np.argmax(on_circle(_COMPASS_RING) - on_circle(_COMPASS_DISC)))
    return _Circle(x, float(heights[best]), _COMPASS_RADIUS * width)


def _stock_strip(card: CardRegion, icon: _IconPlacement, grid_top: int) -> Box:
    """The bottom strip of the card's icon square, also where the card's cut hides it.

    A card above the grid's uncut cards is cut off by the header, so its bottom edge
    is real; any other card's top edge is.
    """
    box = card.box
    card_top = box.y + box.height - card.full_height if card.partial and box.y < grid_top else box.y
    icon_top = card_top + icon.dy
    margin = round(_STRIP_SIDE_MARGIN * icon.side)
    top = icon_top + round(_STRIP_TOP * icon.side)
    bottom = icon_top + round(_STRIP_BOTTOM * icon.side)
    return Box(box.x + icon.dx + margin, top, icon.side - 2 * margin, bottom - top)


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
