"""Reference data and checks on what OCR read: known names, fuzzy matching against them, and validation."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType

from rapidfuzz import fuzz, process

from uncharted_waters_ocr.models import MarketCard, PricedGood

CITIES: tuple[str, ...] = (
    "Stockholm",
    "Copenhagen",
    "Hamburg",
    "Amsterdam",
    "London",
    "Nantes",
    "Marseille",
    "Lisbon",
    "Seville",
    "Venice",
    "Istanbul",
    "Nassau",
    "Boston",
    "Jamaica",
    "Panama City",
    "Cayenne",
    "Rio de Janeiro",
    "Buenos Aires",
    "Las Palmas",
    "St. George’s",
    "Tunis",
    "Alexandria",
    "Luanda",
    "Cape Town",
    "Mozambique",
    "Kolkata",
    "Calicut",
    "Basrah",
    "Aden",
    "Ceylon",
    "Hangzhou",
    "Quanzhou",
    "Manila",
    "Edo",
    "Brunei",
    "Malacca",
    "Pinjarra",
    "Darwin",
    "Santo Domingo",
    "Athens",
)
"""Every city in the game, spelled as the game shows it (README table)."""


@dataclass(frozen=True, slots=True)
class ItemInfo:
    """What is known about a good; unset until the item table is provided."""

    weight: int | None = None
    base_price: int | None = None


ITEMS: Mapping[str, ItemInfo] = MappingProxyType(
    {
        name: ItemInfo()
        for name in (
            "Agate",
            "Alcohol",
            "Bananas",
            "Carpets",
            "Cloth",
            "Diamonds",
            "Dye",
            "Firearms",
            "Fish",
            "Gold",
            "Leather",
            "Meat",
            "Medicine",
            "Paper",
            "Peanuts",
            "Pearls",
            "Porcelain",
            "Tea Leaves",
            "Tin",
            "Tobacco",
        )
    }
)
"""Every good in the game, spelled as the game shows it, with its weight and base price."""

MATCH_THRESHOLD = 80.0
"""A name is only matched when its best score (0-100) reaches this."""


@dataclass(frozen=True, slots=True)
class NameMatch:
    """The best known name for an OCR read, and how well it matched."""

    matched: str | None
    """The canonical name, or None when no name reaches ``MATCH_THRESHOLD``."""
    score: float | None
    """The best score (0-100) even when below the threshold; None when there was nothing to match."""


def normalise(text: str) -> str:
    """Case-folded, typographic apostrophes made straight, whitespace collapsed."""
    text = text.replace("’", "'").replace("‘", "'").replace("`", "'")
    return " ".join(text.casefold().split())


def match_name(raw: str | None, names: Sequence[str]) -> NameMatch:
    """Match ``raw`` against ``names`` by normalised edit-distance similarity."""
    if raw is None or not normalise(raw):
        return NameMatch(None, None)
    best = process.extractOne(raw, names, scorer=fuzz.ratio, processor=normalise)
    if best is None:
        return NameMatch(None, None)
    name, score, _ = best
    # Threshold on the exact score; rounding is for the output only.
    return NameMatch(name if score >= MATCH_THRESHOLD else None, round(float(score), 1))


def match_city(raw: str | None) -> NameMatch:
    """Match an OCR read of a city name against ``CITIES``."""
    return match_name(raw, CITIES)


def match_item(raw: str | None) -> NameMatch:
    """Match an OCR read of a good's name against ``ITEMS``."""
    return match_name(raw, tuple(ITEMS))


_PLAUSIBLE_PCT = (85, 110)
"""The price percentages the game shows (README: prices are 85-110% of the base price), inclusive."""

_PRICE_TOLERANCE = 0.02
"""A price may differ this much (as a fraction) from base price × percentage / 100."""


def validate(target: MarketCard | PricedGood, items: Mapping[str, ItemInfo] = ITEMS) -> None:
    """Add warnings to ``target`` for values that look misread; never change a value.

    Plausibility checks always run. The checks against ``items`` run only for a matched
    item, and each only once its table entry (weight, base price) is filled in.
    """
    info = items.get(target.item_matched) if target.item_matched is not None else None
    _check_price(target, info)
    if isinstance(target, MarketCard):
        _check_weight(target, info)


def _check_price(target: MarketCard | PricedGood, info: ItemInfo | None) -> None:
    if target.price is not None and target.price <= 0:
        target.warnings.append(f"price {target.price} is not a positive number; misread")
    low, high = _PLAUSIBLE_PCT
    if target.price_pct is not None and not low <= target.price_pct <= high:
        target.warnings.append(f"price percentage {target.price_pct}% is outside the plausible {low}-{high}%; misread")
    if info is None or info.base_price is None or target.price is None or target.price_pct is None:
        return
    expected = info.base_price * target.price_pct / 100
    if abs(target.price - expected) > _PRICE_TOLERANCE * expected:
        target.warnings.append(
            f"price {target.price} is not within {_PRICE_TOLERANCE:.0%} of {expected:.0f} "
            f"(base price {info.base_price} for {target.item_matched} at {target.price_pct}%); "
            "misread price or percentage"
        )


def _check_weight(card: MarketCard, info: ItemInfo | None) -> None:
    if card.weight is None:
        return
    if card.weight <= 0:
        card.warnings.append(f"weight {card.weight} is not a positive number; misread")
    if info is not None and info.weight is not None and card.weight != info.weight:
        card.warnings.append(
            f"weight {card.weight} is not the item table's {info.weight} for {card.item_matched}; "
            "misread or wrong item match"
        )
