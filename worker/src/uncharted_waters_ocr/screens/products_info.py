"""Products Info popup: locate its city cards, their names and their goods cells.

Below the popup's navy title bar, the panel lists one beige city card per city, top
to bottom, separated by dark gaps; the list scrolls, so the top and bottom cards may
be cut off by the title bar and the panel's footer. Each card shows a building on the
left, the city name at the top, and goods cells below the name: a dark icon square and
two lines of text. A cell is highlighted (bright yellow-beige) when the good is on board,
which says nothing about its price, so cells are found by their icon square; the
highlight, where there is one, gives the cell's exact box, unless it touches something golden. A collapsed
card shows one row of cells; an opened card shows several, so cells are found wherever they are in the
card, never by a fixed grid. The "Shareable goods" placeholders have no icon and are not
found at all; "Specialties" cells have one, and are told apart by their text.

Everything is measured relative to the title bar and the detected cards and cells,
never as fixed screen fractions.
"""

from dataclasses import dataclass
from statistics import median_low
from typing import cast

import cv2
import numpy as np

from uncharted_waters_ocr.ocr import Box, Image, OcrEngine, TextLine
from uncharted_waters_ocr.preprocess import rescale_and_pad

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
_COLLAPSED_ASPECT = 0.273
"""Height of a collapsed card as a fraction of its width (0.271-0.275 on the test images)."""
_COLLAPSED_HEIGHT_TOLERANCE = 0.15
"""A measured height further than this fraction from the usual one isn't a collapsed card's."""
_OPENED_ASPECT = 1.01
"""Height of an opened card as a fraction of its width. Its goods scroll inside it, so it's always the same."""
_MIN_OPENED_HEIGHT = 1.35
"""A card taller than this, in collapsed heights, is opened. A collapsed one can reach 1.32 at the
bottom of the list, where the footer's colour is close to the card's."""
_PARTIAL_HEIGHT = 0.95
"""A card shorter than this fraction of its whole height is cut off by the title bar or the footer."""
_MIN_VISIBLE_HEIGHT = 0.2
"""Less of a card than this fraction of a collapsed card can't hold a line of text."""
_EDGE_TOLERANCE = 0.05
"""A card whose top is this close to the title bar's bottom (fraction of a collapsed
card's height) starts there."""

_LEFT_OF_ORNAMENT = 0.7
"""The ornament of the title bar reaches over the list only right of this fraction of a card's width."""
_ORNAMENT_REACH = 0.5
"""It ends well above this fraction of a collapsed card's height below the title bar."""
_MAX_GAP_BEIGE = 0.1
"""At most this fraction of a row between two cards is beige, left of the ornament (0 on the test images)."""

# The city name, as fractions of a collapsed card's height (146 px on the test images)...
_NAME_TOP, _NAME_BOTTOM = 0.02, 0.30
"""...from the card's top: the lettering sits at 0.08-0.21, descenders included."""
_NAME_TEXT_HEIGHT = 0.105
"""...its glyph height."""
_MIN_NAME_ROOM = 0.30
"""The name of the card at the top of the list is visible if its first row of goods is at least this
far down. Measured on opened cards: 0.37 and up with a visible name, 0.25 and less without."""
# ...and of the card's width, when the card has no goods cell to align with.
_NAME_LEFT, _NAME_RIGHT = 0.27, 0.88
"""Right of the building, left of the expand chevron. The name starts flush with the left column of cells."""
_LEFT_COLUMN = 0.45
"""Cells of the left column start left of this fraction of the card's width (0.29; those of the right one at 0.65)."""

_MIN_CELL_WIDTH = 0.2
"""A goods cell is at least this fraction of the card's width (0.33 on the test images);
the gold thumbs-up badge in a card's corner is far smaller."""
_MIN_CELL_FILL = 0.5
"""The highlight fills at least this fraction of the cell's box; the icon square inside
and an icon on its corner leave holes and notches."""
_MIN_CELL_ASPECT = 1.8
"""A cell is at least this many times as wide as it is high (2.5 on the test images), so
nothing taller than one cell counts as one."""
_CELL_HEIGHT = 0.132
"""Height of an uncut cell as a fraction of the card's width (0.130-0.135, measured on 11,000 cells)."""
_MAX_CELL_HEIGHT = 0.137
"""A cell taller than this, in the same unit, was found together with something else (0.139 and up)."""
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
"""A square's side is within this fraction of the icons' side (the median of the whole icons)."""
_MIN_ICON_FILL = 0.75
"""The convex hull of a whole square's outline fills at least this fraction of its box (0.87 and up).
The outline itself can fill only 0.55: where a light picture touches a badge on the square's corner,
it goes around the picture. The city's building is left of the icons and isn't measured."""
_MIN_CUT_ICON_FILL = 0.45
"""The outline of a square cut off at the card's top or bottom edge fills at least this fraction; its
picture is a larger share. Not the hull: with it, the ornament in the card's corner would count."""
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

    The card list is cut off at the title bar's bottom edge. A card shorter than a
    collapsed one is cut off. An opened card can be cut off and still be taller, so
    these are cut off too: a card holding a cut-off goods cell, one at the top whose name
    has scrolled out of view, and an opened one at the bottom that isn't as high as a whole one.
    """
    content_top = title_bar.y + title_bar.height
    boxes = _city_card_boxes(image, title_bar)
    if not boxes:
        return []
    collapsed = _collapsed_height(boxes)
    cells = _goods_cells(image, title_bar)
    cells += _cells_without_highlight(image, boxes, collapsed, cells)
    cell_height = _uncut_cell_height(cells, boxes[0].width)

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
        at_top = box.y - content_top <= _EDGE_TOLERANCE * collapsed
        name_area = _name_area(box, collapsed, card_cells, at_top)
        partial = (
            (at_top and name_area is None)
            or box.height < _PARTIAL_HEIGHT * collapsed
            or (box is boxes[-1] and _opened_and_cut(box, collapsed))
            or any(cell.partial for cell in card_cells)
        )
        regions.append(CityCardRegion(box, collapsed, partial, name_area, card_cells))
    return regions


def _collapsed_height(cards: list[Box]) -> int:
    """Height of a collapsed card in the list of ``cards``, which are sorted from top to bottom.

    Only the first and the last card can be cut off, so it's the height of the shortest one
    between them, or of the taller one if there are no others. If that is an opened card's or a
    cut one's, there is none to measure, and the height follows from the width.
    """
    inner = cards[1:-1]
    measured = min(card.height for card in inner) if inner else max(card.height for card in cards)
    usual = round(_COLLAPSED_ASPECT * cards[0].width)
    return measured if abs(measured - usual) <= _COLLAPSED_HEIGHT_TOLERANCE * usual else usual


def _uncut_cell_height(cells: list[Box], card_width: int) -> int:
    """Height of an uncut cell: that of the tallest one, since all have the same size and a cut one is shorter.

    But a highlighted cell that touches the title bar's ornament is found together with it, and is then
    too tall. Measured by that one, all others would count as cut off, so it's left out.
    """
    heights = [cell.height for cell in cells if cell.height <= _MAX_CELL_HEIGHT * card_width]
    return max(heights, default=round(_CELL_HEIGHT * card_width))


def _opened_and_cut(card: Box, collapsed: int) -> bool:
    """An opened card of which only a part is visible."""
    return _MIN_OPENED_HEIGHT * collapsed < card.height < _PARTIAL_HEIGHT * _OPENED_ASPECT * card.width


def read_city_name(image: Image, card: CityCardRegion, engine: OcrEngine, characters: str) -> TextLine | None:
    """Read the city name of ``card``, which has only ``characters``; None when it is hidden or nothing was read."""
    if card.name_area is None:
        return None
    crop = rescale_and_pad(_crop(image, card.name_area), _NAME_TEXT_HEIGHT * card.collapsed_height)
    return engine.read_line(crop, characters)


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


def _city_card_boxes(image: Image, title_bar: Box) -> list[Box]:
    """Bounding boxes of the city cards below the title bar, top to bottom: the beige areas that are wide enough."""
    mask = _search_mask(image, title_bar, _BEIGE_LOW, _BEIGE_HIGH)
    contours = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]
    panels = [Box(*(int(v) for v in cv2.boundingRect(contour))) for contour in contours]
    cards = sorted((b for b in panels if b.width >= _MIN_CARD_WIDTH * title_bar.width), key=lambda b: b.y)
    return [_below_the_ornament(mask, cards[0]), *cards[1:]] if cards else []


def _below_the_ornament(mask: Image, card: Box) -> Box:
    """The first ``card`` without what the title bar's ornament joins to its top: the last bit of the card
    above it, or only the gap. Otherwise, its name would be looked for too far up.

    A few dark rows directly below the title bar stay: a card that close to it starts there.
    """
    collapsed = _COLLAPSED_ASPECT * card.width
    reach = min(card.height, round(_ORNAMENT_REACH * collapsed))
    left_part = mask[card.y : card.y + reach, card.x : card.x + round(_LEFT_OF_ORNAMENT * card.width)]
    gap = np.flatnonzero((left_part > 0).mean(axis=1) <= _MAX_GAP_BEIGE)
    above = int(gap[-1]) + 1 if gap.size else 0
    if above <= _EDGE_TOLERANCE * collapsed:
        return card
    return Box(card.x, card.y + above, card.width, card.height - above)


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
            fill = cv2.contourArea(contour if cut else cv2.convexHull(contour)) / (w * h)
            if fill < (_MIN_CUT_ICON_FILL if cut else _MIN_ICON_FILL):
                continue
            squares.append((Box(card.x + x, card.y + y, w, h), card, cut))
    whole = [icon.width for icon, _, cut in squares if not cut and abs(icon.width - icon.height) <= 0.15 * icon.width]
    # Not the largest: a badge can be found as a part of its square, which is then too large.
    side = median_low(whole) if whole else round(_ICON_SIZE * collapsed)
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


def _name_area(card: Box, collapsed: int, cells: tuple[GoodsCell, ...], at_top: bool) -> Box | None:
    """The line the city name is on, from the card's top; None when it has scrolled out of view.

    Only the card ``at_top`` of the list can have its name above the visible part. If it has no goods
    cell to tell, the name counts as hidden: nothing is lost, since there are no goods to give it to.
    """
    first_row = min((cell.box.y for cell in cells), default=card.y)
    if at_top and first_row - card.y < _MIN_NAME_ROOM * collapsed:
        return None
    top = card.y + round(_NAME_TOP * collapsed)
    bottom = card.y + round(_NAME_BOTTOM * collapsed)
    if cells:  # the name never reaches into the cells below it
        bottom = min(bottom, first_row)
    bottom = min(bottom, card.y + card.height)
    left_column = [cell.box.x for cell in cells if cell.box.x < card.x + _LEFT_COLUMN * card.width]
    left = min(left_column, default=card.x + round(_NAME_LEFT * card.width))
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
