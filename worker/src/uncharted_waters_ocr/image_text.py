"""What was read in one image, before any name in it is matched: the result of the Pipeline's first step.

The texts of all frames of a recording may be held at the same time, so they must stay small:
boxes and lines of text, never a part of the image. Where a patch has to be read again, the
Pipeline cuts it out of the image once more, by the boxes here.
"""

from dataclasses import dataclass, field
from typing import Literal

from uncharted_waters_ocr.models import Screen, Timings
from uncharted_waters_ocr.ocr import Box, TextLine
from uncharted_waters_ocr.screens.classifier import Classification
from uncharted_waters_ocr.screens.market import CardRegion
from uncharted_waters_ocr.screens.products_info import CityCardRegion, GoodsCell


@dataclass(frozen=True, slots=True)
class StockText:
    """The stock strip of a card on the Purchase tab."""

    state: Literal["under_compass", "cut_off", "covered", "sold_out", "read"]
    """Only when it is ``read``, text was looked for in it: whether a good is sold out is decided by colour."""
    line: TextLine | None = None


@dataclass(frozen=True, slots=True)
class CardText:
    """An item card of a market screen."""

    region: CardRegion
    lines: list[TextLine]
    stock: StockText | None
    """None on the Sell tab, which shows no stock."""


@dataclass(frozen=True, slots=True)
class CellText:
    """A goods cell of a Products Info city card."""

    cell: GoodsCell
    lines: list[TextLine]


@dataclass(frozen=True, slots=True)
class CityCardText:
    """A city card of the Products Info popup."""

    region: CityCardRegion
    name: TextLine | None
    """None when nothing was read, or when the name is cut off (``region.name_area``)."""
    cells: list[CellText]


@dataclass(slots=True)
class ImageText:
    """Everything that was read in one image in the first step. Boxes are in pixels of ``screen_area``."""

    file: str
    screen_area: Box = Box(0, 0, 0, 0)
    """The image without the bars around the screen."""
    classification: Classification | None = None
    """Which screen it shows. None when the image couldn't be read that far."""
    title_plate: Box | None = None
    """Where a market screen's city name is, if that was found."""
    city: TextLine | None = None
    """What the title plate says."""
    cards: list[CardText] = field(default_factory=list)
    """Market screens (Purchase / Sell)."""
    city_cards: list[CityCardText] = field(default_factory=list)
    """Products Info popup."""
    timings: Timings = field(default_factory=Timings)
    error: str | None = None
    """Why the image couldn't be read. There are no values in it then. Only a text, since an
    exception would keep the image in memory."""

    @property
    def screen(self) -> Screen:
        return "unknown" if self.classification is None else self.classification.screen
