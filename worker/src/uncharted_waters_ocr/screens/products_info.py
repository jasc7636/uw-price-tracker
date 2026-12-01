"""Products Info popup: locate its city cards, their names and their goods cells.

Below the popup's navy title bar, the panel lists one beige city card per city, top
to bottom, separated by dark gaps; the list scrolls, so the top and bottom cards may
be cut off by the title bar and the panel's footer. Each card shows a building on the
left, the city name at the top, and goods cells below the name: a dark icon square and
two lines of text. A cell is highlighted (bright yellow-beige) when the good is on board,
which says nothing about its price, so cells are found by their icon square; the
highlight, where there is one, gives the cell's exact box. A collapsed card shows one row
of cells; an expanded card shows several, so cells are found wherever they are in the
card, never by a fixed grid. The "Shareable goods" placeholders have no icon and are not
found at all; "Specialties" cells have one, and are told apart by their text.

Everything is measured relative to the title bar and the detected cards and cells,
never as fixed screen fractions.
"""

from dataclasses import dataclass
from typing import cast

import cv2

from uncharted_waters_ocr.ocr import Box, Image, OcrEngine, TextLine
from uncharted_waters_ocr.preprocess import rescale_and_pad
from uncharted_waters_ocr.screens.market import CITY_ALLOWLIST

# The cards' beige (OpenCV HSV), as on the market screen but a little more saturated
# at the card's top rim. The gaps between cards are dark (V ~40-50) and stay out.
_BEIGE_LOW, _BEIGE_HIGH = (5, 15, 110), (35, 130, 255)
# The goods cells' highlight: brighter than the card (V ~225 against ~160-205) and
# more saturated than the "Shareable goods" placeholder (S ~85 against ~55).
_HIGHLIGHT_LOW, _HIGHLIGHT_HIGH = (15, 65, 205), (32, 130, 255)

_CLOSE = 0.01
"""Closing kernel, as a fraction of the image width: joins the beige or highlight
around lettering and icons."""

_MIN_CARD_WIDTH = 0.75
"""A city card spans at least this fraction of the title bar's width (0.94 on the test images)."""
_PARTIAL_HEIGHT = 0.95
"""A card shorter than this fraction of a collapsed card's height is cut off by the
title bar or the footer."""
_MIN_VISIBLE_HEIGHT = 0.2
"""Less of a card than this fraction of a collapsed card can't hold a line of text."""
_EDGE_TOLERANCE = 0.05
"""A card whose top is this close to the title bar's bottom (fraction of a collapsed
card's height) starts there."""

# The city name, as fractions of a collapsed card's height (146 px on the test images)...
_NAME_TOP, _NAME_BOTTOM = 0.02, 0.30
"""...from the card's top: the lettering sits at 0.08-0.21, descenders included."""
_NAME_TEXT_HEIGHT = 0.105
"""...its glyph height."""
# ...and of the card's width, when the card has no goods cell to align with.
_NAME_LEFT, _NAME_RIGHT = 0.27, 0.88
"""Right of the building, left of the expand chevron. The name starts flush with the cells."""

_MIN_CELL_WIDTH = 0.2
"""A goods cell is at least this fraction of the card's width (0.33 on the test images);
the gold thumbs-up badge in a card's corner is far smaller."""
_MIN_CELL_FILL = 0.5
"""The highlight fills at least this fraction of the cell's box; the icon square inside
and an icon on its corner leave holes and notches."""
_MIN_CELL_ASPECT = 1.8
"""A cell is at least this many times as wide as it is high (2.5 on the test images), so
nothing taller than one cell counts as one."""
_PARTIAL_CELL_HEIGHT = 0.95
"""A cell shorter than this fraction of an uncut cell's height is cut off."""
_MIN_VISIBLE_CELL_HEIGHT = 0.25
"""Less of a cell than this fraction of its height can't hold a line of text."""
_CELL_TEXT_LEFT = 0.37
"""The cell's text starts right of its icon square, at this fraction of the cell width..."""
_CELL_TEXT_RIGHT_MARGIN = 0.02
"""...and ends this fraction of the cell width before its right edge."""
_CELL_TEXT_HEIGHT = 0.19
"""Glyph height of the cell's text as a fraction of the cell height (13-15 px on 71 px)."""

# A goods cell's icon square: a dark frame around the good's picture.
_ICON_MAX_V = 70
"""The square's pixels are this dark or darker (OpenCV V, 0-255); the card is V 160 and up."""
_ICON_SIZE = 0.37
"""Expected side of the square as a fraction of a collapsed card's height (54-55 px on 146)."""
_ICON_SIZE_TOLERANCE = 0.25
"""A square's side is within this fraction of the icons' side (the largest whole icon's)."""
_MIN_ICON_FILL = 0.75
"""Dark pixels fill at least this fraction of a whole square (0.92-0.95 on the test images;
0.8 with a badge on its corner). The city's building, also dark, fills 0.2-0.55."""
_MIN_CUT_ICON_FILL = 0.45
"""...and of a square cut off at the card's top or bottom edge, whose picture is a larger share."""
_MIN_ICON_LEFT = 0.25
"""Icons start at least this fraction of the card's width from its left (0.29); the building is left of it."""
# The cell around its icon, in icon sides (measured on highlighted cells).
_CELL_FROM_ICON_X, _CELL_FROM_ICON_Y = 0.12, 0.13
"""The cell's left and top edges lie this far left of and above the icon's."""
_CELL_WIDTH_IN_ICONS, _CELL_HEIGHT_IN_ICONS = 3.3, 1.3


@dataclass(frozen=True, slots=True)
class GoodsCell:
    """One goods cell inside a city card, in full-image pixels."""

    box: Box
    """The visible part of the cell."""
    text_area: Box
    """The name and price lines: right of the icon square."""
    full_height: int
    """Height of an uncut cell; the text size follows from it."""
    partial: bool
    """The cell is cut off by the title bar or the footer."""


@dataclass(frozen=True, slots=True)
class CityCardRegion:
    """Where one city card is, in full-image pixels."""

    box: Box
    """The visible part of the card."""
    collapsed_height: int
    """Height of a collapsed card in this list; the name's size and place follow from it."""
    partial: bool
    """The card is cut off by the title bar or the footer."""
    name_area: Box | None
    """The city name's line; None when the card's cut hides it."""
    cells: tuple[GoodsCell, ...]
    """Goods cells in reading order."""


def find_city_cards(image: Image, title_bar: Box) -> list[CityCardRegion]:
    """Every city card below the popup's ``title_bar``, top to bottom.

    The card list is cut off at the title bar's bottom edge. Cards not at the top or
    bottom of the list are never cut off, so the shortest of them is a collapsed card;
    a card shorter than that is cut off. An expanded card can be cut off and still be
    taller, so a card holding a cut-off goods cell is cut off too.
    """
    content_top = title_bar.y + title_bar.height
    boxes = sorted(
        (b for b in _beige_panels(image, title_bar) if b.width >= _MIN_CARD_WIDTH * title_bar.width),
        key=lambda b: b.y,
    )
    if not boxes:
        return []
    inner = boxes[1:-1]
    collapsed = min(b.height for b in inner) if inner else max(b.height for b in boxes)
    cells = _goods_cells(image, title_bar)
    cells += _cells_without_highlight(image, boxes, collapsed, cells)
    # Every cell has the same size, and a cut one is shorter.
    cell_height = max((cell.height for cell in cells), default=0)

    regions = []
    for box in boxes:
        if box.height < _MIN_VISIBLE_HEIGHT * collapsed:
            continue
        card_cells = _reading_order(
            tuple(
                _goods_cell(cell, cell_height)
                for cell in cells
                if _centre_inside(cell, box) and cell.height >= _MIN_VISIBLE_CELL_HEIGHT * cell_height
            )
        )
        partial = box.height < _PARTIAL_HEIGHT * collapsed or any(cell.partial for cell in card_cells)
        cut_at_top = partial and box.y - content_top <= _EDGE_TOLERANCE * collapsed
        name_area = _name_area(box, collapsed, card_cells, cut_at_top)
        regions.append(CityCardRegion(box, collapsed, partial, name_area, card_cells))
    return regions


def read_city_name(image: Image, card: CityCardRegion, engine: OcrEngine) -> TextLine | None:
    """Read the city name of ``card``; None when it is hidden or nothing was read."""
    if card.name_area is None:
        return None
    crop = rescale_and_pad(_crop(image, card.name_area), _NAME_TEXT_HEIGHT * card.collapsed_height)
    return engine.read_line(crop, CITY_ALLOWLIST)


def cell_text_crop(image: Image, cell: GoodsCell) -> Image:
    """The cell's text area, rescaled and padded for OCR."""
    return rescale_and_pad(_crop(image, cell.text_area), _CELL_TEXT_HEIGHT * cell.full_height)


def _crop(image: Image, box: Box) -> Image:
    return image[box.y : box.y + box.height, box.x : box.x + box.width]


def _search_mask(image: Image, title_bar: Box, low: tuple[int, int, int], high: tuple[int, int, int]) -> Image:
    """The colour mask, limited to the panel below the title bar and closed over lettering."""
    width = image.shape[1]
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    mask = cv2.inRange(hsv, low, high)
    mask[: title_bar.y + title_bar.height] = 0
    mask[:, : title_bar.x] = 0
    mask[:, title_bar.x + title_bar.width :] = 0
    close = max(3, round(_CLOSE * width))
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (close, close))
    return cast(Image, cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel))


def _beige_panels(image: Image, title_bar: Box) -> list[Box]:
    """Bounding boxes of the beige areas below the title bar: the city cards, and smaller bits."""
    mask = _search_mask(image, title_bar, _BEIGE_LOW, _BEIGE_HIGH)
    contours = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]
    return [Box(*(int(v) for v in cv2.boundingRect(contour))) for contour in contours]


def _goods_cells(image: Image, title_bar: Box) -> list[Box]:
    """Bounding boxes of the highlighted cells below the title bar, of any number per card."""
    mask = _search_mask(image, title_bar, _HIGHLIGHT_LOW, _HIGHLIGHT_HIGH)
    min_width = _MIN_CELL_WIDTH * _MIN_CARD_WIDTH * title_bar.width
    cells = []
    for contour in cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
        x, y, w, h = (int(v) for v in cv2.boundingRect(contour))
        if w < min_width or w < _MIN_CELL_ASPECT * h or cv2.contourArea(contour) < _MIN_CELL_FILL * w * h:
            continue
        cells.append(Box(x, y, w, h))
    return cells


def _cells_without_highlight(image: Image, cards: list[Box], collapsed: int, highlighted: list[Box]) -> list[Box]:
    """Boxes of the goods cells that aren't highlighted, from their icon squares.

    A cell cut off at a card's top or bottom edge gets the visible part of its box.
    """
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    dark = cv2.inRange(hsv, (0, 0, 0), (180, 255, _ICON_MAX_V))
    squares: list[tuple[Box, Box, bool]] = []
    # (icon, card, cut) for every candidate square
    for card in cards:
        inside = dark[card.y : card.y + card.height, card.x : card.x + card.width]
        for contour in cv2.findContours(inside, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
            x, y, w, h = (int(v) for v in cv2.boundingRect(contour))
            if x < _MIN_ICON_LEFT * card.width or w < (1 - _ICON_SIZE_TOLERANCE) * _ICON_SIZE * collapsed:
                continue
            cut = y == 0 or y + h == card.height
            fill = cv2.contourArea(contour) / (w * h)
            if fill < (_MIN_CUT_ICON_FILL if cut else _MIN_ICON_FILL):
                continue
            squares.append((Box(card.x + x, card.y + y, w, h), card, cut))
    whole = [icon.width for icon, _, cut in squares if not cut and abs(icon.width - icon.height) <= 0.15 * icon.width]
    side = max(whole, default=round(_ICON_SIZE * collapsed))
    cells = []
    for icon, card, cut in squares:
        if abs(icon.width - side) > _ICON_SIZE_TOLERANCE * side:
            continue
        if not cut and abs(icon.height - side) > _ICON_SIZE_TOLERANCE * side:
            continue
        # A cut square shows its whole width; its top is known only when its bottom isn't cut.
        top = icon.y if not (cut and icon.y == card.y) else icon.y + icon.height - side
        box = Box(
            icon.x - round(_CELL_FROM_ICON_X * side),
            top - round(_CELL_FROM_ICON_Y * side),
            round(_CELL_WIDTH_IN_ICONS * side),
            round(_CELL_HEIGHT_IN_ICONS * side),
        )
        box = _clip(box, card)
        if box.height > 0 and not any(_centre_inside(box, other) for other in highlighted):
            cells.append(box)
    return cells


def _clip(box: Box, outer: Box) -> Box:
    """The part of ``box`` inside ``outer``."""
    left, top = max(box.x, outer.x), max(box.y, outer.y)
    right = min(box.x + box.width, outer.x + outer.width)
    bottom = min(box.y + box.height, outer.y + outer.height)
    return Box(left, top, max(right - left, 0), max(bottom - top, 0))


def _goods_cell(box: Box, full_height: int) -> GoodsCell:
    left = box.x + round(_CELL_TEXT_LEFT * box.width)
    right = box.x + box.width - round(_CELL_TEXT_RIGHT_MARGIN * box.width)
    text_area = Box(left, box.y, max(right - left, 0), box.height)
    return GoodsCell(box, text_area, full_height, box.height < _PARTIAL_CELL_HEIGHT * full_height)


def _name_area(card: Box, collapsed: int, cells: tuple[GoodsCell, ...], cut_at_top: bool) -> Box | None:
    """The line the city name is on, from the card's top; None when the cut hides it."""
    if cut_at_top:
        return None
    top = card.y + round(_NAME_TOP * collapsed)
    bottom = card.y + round(_NAME_BOTTOM * collapsed)
    if cells:  # the name never reaches into the cells below it
        bottom = min(bottom, min(cell.box.y for cell in cells))
    bottom = min(bottom, card.y + card.height)
    left = min((cell.box.x for cell in cells), default=card.x + round(_NAME_LEFT * card.width))
    right = card.x + round(_NAME_RIGHT * card.width)
    if bottom - top < _NAME_TEXT_HEIGHT * collapsed:
        return None
    return Box(left, top, right - left, bottom - top)


def _centre_inside(inner: Box, outer: Box) -> bool:
    """The centre of ``inner`` lies inside ``outer``."""
    cx, cy = inner.x + inner.width / 2, inner.y + inner.height / 2
    return outer.x <= cx <= outer.x + outer.width and outer.y <= cy <= outer.y + outer.height


def _reading_order(cells: tuple[GoodsCell, ...]) -> tuple[GoodsCell, ...]:
    """Rows top to bottom (cells whose vertical centres are within half a cell), each left to right."""
    rows: list[list[GoodsCell]] = []
    for cell in sorted(cells, key=lambda c: c.box.y + c.box.height / 2):
        centre = cell.box.y + cell.box.height / 2
        if rows and abs(centre - (rows[-1][0].box.y + rows[-1][0].box.height / 2)) <= cell.full_height / 2:
            rows[-1].append(cell)
        else:
            rows.append([cell])
    return tuple(cell for row in rows for cell in sorted(row, key=lambda c: c.box.x))
