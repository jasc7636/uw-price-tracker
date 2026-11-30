"""Result schema: one ImageResult per input image."""

from typing import Literal

from pydantic import BaseModel, Field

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
    warnings: list[str] = Field(default_factory=list)


class PopupCityRow(BaseModel):
    """One city card in the Products Info popup."""

    city_raw: str | None = None
    city_matched: str | None = None
    city_score: float | None = None
    city_confidence: float | None = None
    """OCR confidence (0-1) of the city name read."""
    partial: bool = False
    goods: list[PricedGood] = Field(default_factory=list)
    """Only the priced goods; "Specialties" and "Shareable goods" cells are left out."""
    warnings: list[str] = Field(default_factory=list)


class ImageResult(BaseModel):
    """Everything read from one screenshot."""

    file: str
    engine: str
    screen: Screen = "unknown"
    city_raw: str | None = None
    city_matched: str | None = None
    city_score: float | None = None
    city_confidence: float | None = None
    """OCR confidence (0-1) of the city name read; market screens."""
    cards: list[MarketCard] = Field(default_factory=list)
    """Market screens (Purchase / Sell)."""
    city_rows: list[PopupCityRow] = Field(default_factory=list)
    """Products Info popup."""
    warnings: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)
    timings: Timings = Field(default_factory=Timings)
