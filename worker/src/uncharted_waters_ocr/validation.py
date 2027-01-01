"""Checks on what OCR read against the rules file: fuzzy matching of names, and validation.

Every function takes the ``Rules`` to check against, by default ``default_rules()`` (the
``RULES_FILE`` or the bundled copy).
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from rapidfuzz import fuzz, process

from uncharted_waters_ocr.models import MarketCard, PricedGood
from uncharted_waters_ocr.rules import ItemInfo, Rules, default_rules


@dataclass(frozen=True, slots=True)
class NameMatch:
    """The best known name for an OCR read, and how well it matched."""

    matched: str | None
    """The canonical name, or None when no name reaches the rules' match threshold."""
    score: float | None
    """The best score (0-100) even when below the threshold; None when there was nothing to match."""


def normalise(text: str) -> str:
    """Case-folded, typographic apostrophes made straight, whitespace collapsed."""
    text = text.replace("’", "'").replace("‘", "'").replace("`", "'")
    return " ".join(text.casefold().split())


def match_name(raw: str | None, names: Sequence[str], threshold: float) -> NameMatch:
    """Match ``raw`` against ``names`` by normalised edit-distance similarity."""
    if raw is None or not normalise(raw):
        return NameMatch(None, None)
    best = process.extractOne(raw, names, scorer=fuzz.ratio, processor=normalise)
    if best is None:
        return NameMatch(None, None)
    name, score, _ = best
    # Threshold on the exact score; rounding is for the output only.
    return NameMatch(name if score >= threshold else None, round(float(score), 1))


def match_city(raw: str | None, rules: Rules | None = None) -> NameMatch:
    """Match an OCR read of a city name against the rules' cities."""
    rules = default_rules() if rules is None else rules
    return match_name(raw, rules.cities, rules.name_match_threshold)


def match_item(raw: str | None, rules: Rules | None = None) -> NameMatch:
    """Match an OCR read of a good's name against the rules' goods."""
    rules = default_rules() if rules is None else rules
    return match_name(raw, tuple(rules.items), rules.name_match_threshold)


Check = Literal["price", "price_pct", "weight", "stock"]
"""The field a failed check is about. A price inconsistent with the base price and the
percentage is about ``price``."""


@dataclass(frozen=True, slots=True)
class Problem:
    """A value that looks misread."""

    check: Check
    message: str


def check(target: MarketCard | PricedGood, rules: Rules | None = None) -> list[Problem]:
    """What looks misread in ``target``; never changes a value.

    Plausibility checks always run. The checks against the matched item's weight and base
    price run only when the rules know that value.
    """
    rules = default_rules() if rules is None else rules
    info = rules.items.get(target.item_matched) if target.item_matched is not None else None
    problems = _check_price(target, info, rules)
    if isinstance(target, MarketCard):
        problems += _check_weight(target, info)
        problems += _check_stock(target, rules)
    return problems


def validate(target: MarketCard | PricedGood, rules: Rules | None = None) -> None:
    """Add a warning to ``target`` for each problem ``check`` finds; never change a value."""
    target.warnings.extend(problem.message for problem in check(target, rules))


def _check_price(target: MarketCard | PricedGood, info: ItemInfo | None, rules: Rules) -> list[Problem]:
    problems = []
    if target.price is not None and target.price <= 0:
        problems.append(Problem("price", f"price {target.price} is not a positive number; misread"))
    if target.price_pct is not None and target.price_pct not in rules.price_pct:
        problems.append(
            Problem(
                "price_pct",
                f"price percentage {target.price_pct}% is outside the plausible {rules.price_pct}%; misread",
            )
        )
    if info is None or info.base_price is None or target.price is None or target.price_pct is None:
        return problems
    # rules.price_check is "rounded_pct", the only mode: the game shows the percentage rounded.
    if not _pct_fits(target.price, target.price_pct, info.base_price):
        shown = _rounded_pct(target.price, info.base_price)
        problems.append(
            Problem(
                "price",
                f"price {target.price} is {shown}% of the base price {info.base_price} for {target.item_matched}, "
                f"not the {target.price_pct}% read; misread price or percentage",
            )
        )
    return problems


def _pct_fits(price: int, pct: int, base_price: int) -> bool:
    """``price × 100 ÷ base_price`` is at most 0.51 away from ``pct``; in integers, so exactly.

    So an exact half fits both percentages beside it: the game rounds some halves down, probably
    because it calculates with floating-point numbers (812 of 800 is 101.5%, shown as 101%).
    The server checks the same (``internal/rules``).
    """
    return 100 * abs(100 * price - pct * base_price) <= 51 * base_price


def _rounded_pct(price: int, base_price: int) -> int:
    """``price × 100 ÷ base_price`` rounded to an integer, halves up; in integers, so exactly."""
    return (2 * 100 * price + base_price) // (2 * base_price)


def _check_weight(card: MarketCard, info: ItemInfo | None) -> list[Problem]:
    problems: list[Problem] = []
    if card.weight is None:
        return problems
    if card.weight <= 0:
        problems.append(Problem("weight", f"weight {card.weight} is not a positive number; misread"))
    if info is not None and info.weight is not None and card.weight != info.weight:
        problems.append(
            Problem(
                "weight",
                f"weight {card.weight} is not the rules' {info.weight} for {card.item_matched}; "
                "misread or wrong item match",
            )
        )
    return problems


def _check_stock(card: MarketCard, rules: Rules) -> list[Problem]:
    if card.stock is None or card.stock in rules.stock:
        return []
    if card.stock == 0:
        # The game shows "Sold out" instead of a 0, so 0 is only plausible for a sold-out card.
        if card.sold_out:
            return []
        return [
            Problem("stock", f"stock 0 is outside the plausible {rules.stock} and the card isn't sold out; misread")
        ]
    return [Problem("stock", f"stock {card.stock} is outside the plausible {rules.stock}; misread")]
