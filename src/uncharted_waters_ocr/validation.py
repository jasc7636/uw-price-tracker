"""Reference data and checks on what OCR read: known names and fuzzy matching against them."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType

from rapidfuzz import fuzz, process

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
