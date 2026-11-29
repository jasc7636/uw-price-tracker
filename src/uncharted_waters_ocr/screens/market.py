"""Market screen (Purchase / Sell): locate and read its parts.

The city title plate sits at the top left of the header: a single line of white
lettering, followed by a gold "?" icon, above the shopkeeper's speech bubble. It is
found by colour and contour: a chain of white glyph-sized blobs that starts at the
left edge of the header. The search window is the generous part of the screen where
the header is expected; the plate's box comes from the glyphs found, and glyph sizes
and gaps are relative to the image width, never fixed pixel positions.
"""

import cv2

from uncharted_waters_ocr.ocr import Box, Image, OcrEngine, TextLine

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
