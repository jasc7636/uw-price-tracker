"""Result schema: one ImageResult per input image."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Screen = Literal["purchase", "sell", "products_info", "unknown"]

MARKET_SCREENS: frozenset[Screen] = frozenset({"purchase", "sell"})
"""The market's two tabs, which share one layout."""

BBox = tuple[int, int, int, int]
"""``(x, y, width, height)`` in pixels of the image."""


class Timings(BaseModel):
    """Per-stage wall-clock times in milliseconds."""

    load: float = 0.0
    classify: float = 0.0
    segment: float = 0.0
    ocr: float = 0.0
    total: float = 0.0


class MarketCard(BaseModel):
    """One item card on the Purchase or Sell tab."""

    partial: bool = False
    bbox: BBox | None = None
    """Where the card is in the image."""
    item_raw: str | None = None
    item_matched: str | None = None
    item_score: float | None = None
    price_raw: str | None = None
    """The text the price and percentage were read from."""
    price: int | None = None
    price_pct: int | None = None
    weight: int | None = None
    stock_raw: str | None = None
    """The text read on the card's stock strip; None when nothing was read (or sold out)."""
    stock: int | None = None
    """Purchase tab only."""
    sold_out: bool | None = None
    """Purchase tab only."""
    confidence: dict[str, float] = Field(default_factory=dict)
    """OCR confidence (0-1) per field name, for the fields that text was read for (even
    when the text holds no value)."""
    engines: dict[str, str] = Field(default_factory=dict)
    """The engine that read each field in ``confidence``."""
    warnings: list[str] = Field(default_factory=list)


class PricedGood(BaseModel):
    """One priced goods cell inside a Products Info city row."""

    bbox: BBox | None = None
    """Where the goods cell is in the image."""
    item_raw: str | None = None
    item_matched: str | None = None
    item_score: float | None = None
    price_raw: str | None = None
    """The text the price and percentage were read from."""
    price: int | None = None
    price_pct: int | None = None
    confidence: dict[str, float] = Field(default_factory=dict)
    engines: dict[str, str] = Field(default_factory=dict)
    """The engine that read each field in ``confidence``."""
    warnings: list[str] = Field(default_factory=list)


class PopupCityRow(BaseModel):
    """One city card in the Products Info popup."""

    city_raw: str | None = None
    city_matched: str | None = None
    city_score: float | None = None
    city_confidence: float | None = None
    """OCR confidence (0-1) of the city name read."""
    city_engine: str | None = None
    """The engine that read the city name."""
    partial: bool = False
    goods: list[PricedGood] = Field(default_factory=list)
    """Only the priced goods; "Specialties" and "Shareable goods" cells are left out."""
    warnings: list[str] = Field(default_factory=list)


class ImageResult(BaseModel):
    """Everything read from one screenshot."""

    model_config = ConfigDict(arbitrary_types_allowed=True)

    file: str
    engine: str
    """The engine that reads everything first."""
    fallback_engine: str | None = None
    """The engine that reads a patch again when the first engine's read can't be trusted."""
    screen: Screen = "unknown"
    language: str | None = None
    """The code of the language the screen was read in, as in the rules file; None for an unknown screen."""
    city_raw: str | None = None
    city_matched: str | None = None
    city_score: float | None = None
    city_confidence: float | None = None
    """OCR confidence (0-1) of the city name read; market screens."""
    city_engine: str | None = None
    """The engine that read the city name; market screens."""
    city_warnings: list[str] = Field(default_factory=list)
    """What every reading of the market screen gets warned about its city: the other engine's read."""
    cards: list[MarketCard] = Field(default_factory=list)
    """Market screens (Purchase / Sell)."""
    city_rows: list[PopupCityRow] = Field(default_factory=list)
    """Products Info popup."""
    warnings: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)
    bug: Exception | None = Field(default=None, exclude=True, repr=False)
    """The exception behind ``errors``, unless the file is to blame. Not part of the output, and
    only set by ``Pipeline.process``."""
    timings: Timings = Field(default_factory=Timings)
