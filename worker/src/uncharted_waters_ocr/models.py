"""Result schema: one ImageResult per input image."""

from typing import Literal

from pydantic import BaseModel, Field

Screen = Literal["purchase", "sell", "products_info", "unknown"]

MARKET_SCREENS: frozenset[Screen] = frozenset({"purchase", "sell"})
"""The market's two tabs, which share one layout."""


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
    item_raw: str | None = None
    item_matched: str | None = None
    item_score: float | None = None
    price: int | None = None
    price_pct: int | None = None
    weight: int | None = None
    stock: int | None = None
    """Purchase tab only."""
    sold_out: bool | None = None
    """Purchase tab only."""
    confidence: dict[str, float] = Field(default_factory=dict)
    """OCR confidence (0-1) per field name, for the fields that were read."""
    warnings: list[str] = Field(default_factory=list)


class PricedGood(BaseModel):
    """One priced goods cell inside a Products Info city row."""

    item_raw: str | None = None
    item_matched: str | None = None
    item_score: float | None = None
    price: int | None = None
    price_pct: int | None = None
    confidence: dict[str, float] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)


class PopupCityRow(BaseModel):
    """One city card in the Products Info popup."""

    city_raw: str | None = None
    city_matched: str | None = None
    city_score: float | None = None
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
    cards: list[MarketCard] = Field(default_factory=list)
    """Market screens (Purchase / Sell)."""
    city_rows: list[PopupCityRow] = Field(default_factory=list)
    """Products Info popup."""
    warnings: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)
    timings: Timings = Field(default_factory=Timings)
