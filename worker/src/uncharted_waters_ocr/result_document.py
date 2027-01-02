"""The result document: what the worker hands to the database for one observation.

``result_document`` turns what the Pipeline read from an image into readings and applies
the reject/warn table:

| Failed check | Result |
| --- | --- |
| City not matched | rejected, ``city_unmatched`` |
| Good not matched | rejected, ``item_unmatched`` |
| Price or percentage missing | rejected, ``no_price`` |
| Percentage outside the plausible range | rejected, ``implausible`` |
| Price inconsistent with base price and percentage | rejected, ``implausible`` |
| Weight differs from the good's weight | rejected, ``implausible`` |
| Price or weight not positive | rejected, ``implausible`` |
| Stock implausible | stock value set to null (its raw text stays), warning; the reading is kept |

The first failed check in table order gives the reason. Every read field is an extracted
value (value, raw text, confidence, engine), or null when nothing was read for it. Its
engine is the one whose read of the field's patch was kept (see ``fallback``).

A card or popup row that is cut off only gives a reading if none of these checks fails: its city,
good, price and percentage are all recognised, and make sense. Otherwise it leaves no trace, not
even a warning: another screenshot is quicker than completing it by hand.

The document is defined by the shared JSON Schema ``api/result-document.schema.json``,
which the server validates it against; the package bundles a copy.
"""

from dataclasses import dataclass
from importlib.resources import files
from importlib.resources.abc import Traversable
from typing import Literal

from pydantic import BaseModel

from uncharted_waters_ocr.models import BBox, ImageResult, MarketCard, PricedGood, Screen
from uncharted_waters_ocr.rules import Rules, default_rules
from uncharted_waters_ocr.validation import Problem, check

RESULT_DOCUMENT_SCHEMA: Traversable = files("uncharted_waters_ocr") / "data" / "result-document.schema.json"
"""The package's copy of the shared result-document JSON Schema."""

RejectReason = Literal["city_unmatched", "item_unmatched", "no_price", "implausible"]

_REJECTING_CHECKS = frozenset({"price", "price_pct", "weight"})
"""Checks whose failure rejects the reading as implausible; a failed stock check only nulls the stock."""


class ExtractedName(BaseModel):
    """A city or good as read: ``value`` is the matched name, None when nothing matched."""

    value: str | None
    raw: str
    confidence: float
    engine: str


class ExtractedNumber(BaseModel):
    """A price or percentage as read: ``value`` is None when the text holds none."""

    value: int | None
    raw: str
    confidence: float
    engine: str


class ExtractedStock(BaseModel):
    """A stock as read: ``value`` is None when the text holds none or the stock is implausible.

    A sold-out stock is decided by colour, not read: value 0, and ``raw``,
    ``confidence`` and ``engine`` None.
    """

    value: int | None
    raw: str | None
    confidence: float | None
    engine: str | None


class Location(BaseModel):
    """A place of a reading: a frame of the video (or the image) and a box in it, where its good can be seen."""

    frame_ms: int | None = None
    """Position in the video; None for images."""
    bbox: BBox
    """The card, or the popup's goods cell. ``ObservationProcessor`` gives those of a video in the
    pixels of the frame's saved picture."""
    matches: bool
    """The reading's price, percentage and stock were read here."""


class Reading(BaseModel):
    """One market card or priced Products Info good, rejected or not."""

    city: ExtractedName | None
    item: ExtractedName | None
    price: ExtractedNumber | None
    price_pct: ExtractedNumber | None
    stock: ExtractedStock | None
    screen: Screen
    partial: bool
    """The card, or the popup row holding the good, is cut off."""
    locations: list[Location]
    """In video order. At least one matches."""
    warnings: list[str]
    rejected: bool
    reason: RejectReason | None

    @property
    def incomplete(self) -> bool:
        """It is from a cut-off card on which something wasn't recognised, so it doesn't count.

        An implausible value is one too: digits of which only the upper half is visible are
        read as others, such as 448 (100%) as 44 and 1%.
        """
        return self.partial and self.rejected


class ResultDocument(BaseModel):
    """Everything read from one observation, as the server's ``complete_job`` takes it."""

    processing_ms: int
    language: str | None
    """The code of the language the game was read in; None when no known screen was seen."""
    screens: list[Screen]
    cities: list[str]
    warnings: list[str]
    readings: list[Reading]


def result_document(
    image: ImageResult, processing_ms: int, rules: Rules | None = None, frame_ms: int | None = None
) -> ResultDocument:
    """The result document of an observation that is the single image ``image``.

    ``rules`` are the game data the readings are checked against (by default
    ``default_rules()``); use the ones the Pipeline matched names with. ``frame_ms`` is
    the image's time in its video, None for an image.

    Incomplete readings of cut-off cards are left out, but not for a frame of a video: there
    they can be places of readings from other frames, so ``merging`` drops them.
    """
    rules = default_rules() if rules is None else rules
    readings: list[Reading] = []
    cities: list[str] = []
    warnings = list(image.warnings)
    if image.city_matched is not None:
        cities.append(image.city_matched)
    if not image.cards:  # no reading to carry them
        warnings.extend(image.city_warnings)
    city = _extracted(ExtractedName, image.city_matched, image.city_raw, image.city_confidence, image.city_engine)
    for card in image.cards:
        context = _Context(city, card.partial, image.screen, image.city_warnings, frame_ms)
        readings.append(_reading(card, context, rules))
    for row in image.city_rows:
        if row.city_matched is not None and row.city_matched not in cities:
            cities.append(row.city_matched)
        if not row.goods and not row.partial:  # no reading to carry them; a cut-off row leaves no trace
            warnings.extend(row.warnings)
        row_city = _extracted(ExtractedName, row.city_matched, row.city_raw, row.city_confidence, row.city_engine)
        context = _Context(row_city, row.partial, image.screen, row.warnings, frame_ms)
        readings.extend(_reading(good, context, rules) for good in row.goods)
    if frame_ms is None:
        readings = [reading for reading in readings if not reading.incomplete]
    return ResultDocument(
        processing_ms=processing_ms,
        language=image.language,
        screens=[image.screen],
        cities=cities,
        warnings=warnings,
        readings=readings,
    )


@dataclass(frozen=True, slots=True)
class _Context:
    """What a reading takes from the screen or popup row it was found on."""

    city: ExtractedName | None
    partial: bool
    """The card, or the popup row holding the good, is cut off."""
    screen: Screen
    warnings: list[str]
    """About the city: of the popup row holding the good, or of the market screen."""
    frame_ms: int | None
    """The image's time in its video; None for an image."""


def _reading(target: MarketCard | PricedGood, context: _Context, rules: Rules) -> Reading:
    problems = check(target, rules)
    warnings = [*context.warnings, *target.warnings]
    # The Pipeline has added these warnings already; a target that wasn't validated gets them here.
    warnings += [p.message for p in problems if p.message not in warnings]
    confidence, engine = target.confidence, target.engines
    stock = None
    if isinstance(target, MarketCard):
        value = None if any(p.check == "stock" for p in problems) else target.stock
        stock = _extracted(ExtractedStock, value, target.stock_raw, confidence.get("stock"), engine.get("stock"))
        if stock is None and target.stock is not None:  # sold out: decided by colour, not read
            stock = ExtractedStock(value=value, raw=None, confidence=None, engine=None)
    if target.bbox is None:
        raise ValueError(f"no box for {target!r}; the Pipeline sets one for every card and goods cell")
    reading = Reading(
        city=context.city,
        item=_extracted(ExtractedName, target.item_matched, target.item_raw, confidence.get("item"), engine.get("item")),
        price=_extracted(ExtractedNumber, target.price, target.price_raw, confidence.get("price"), engine.get("price")),
        price_pct=_extracted(
            ExtractedNumber, target.price_pct, target.price_raw, confidence.get("price_pct"), engine.get("price_pct")
        ),
        stock=stock,
        screen=context.screen,
        partial=context.partial,
        locations=[Location(frame_ms=context.frame_ms, bbox=target.bbox, matches=True)],
        warnings=warnings,
        rejected=False,
        reason=None,
    )
    reading.reason = _reject_reason(reading, problems)
    reading.rejected = reading.reason is not None
    return reading


def _reject_reason(reading: Reading, problems: list[Problem]) -> RejectReason | None:
    """The first failed check of the reject/warn table, in table order; None when none failed."""
    if reading.city is None or reading.city.value is None:
        return "city_unmatched"
    if reading.item is None or reading.item.value is None:
        return "item_unmatched"
    if any(field is None or field.value is None for field in (reading.price, reading.price_pct)):
        return "no_price"
    if any(p.check in _REJECTING_CHECKS for p in problems):
        return "implausible"
    return None


def _extracted[T: (ExtractedName, ExtractedNumber, ExtractedStock)](
    kind: type[T], value: object, raw: str | None, confidence: float | None, engine: str | None
) -> T | None:
    """None when no text was read. Validated, so a value read without a confidence or engine raises."""
    if raw is None:
        return None
    return kind.model_validate({"value": value, "raw": raw, "confidence": confidence, "engine": engine})
