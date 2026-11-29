"""Seam B: fuzzy matching and validation of what OCR read against the known names and item table, no engine needed."""

import pytest

from uncharted_waters_ocr.models import MarketCard, PricedGood
from uncharted_waters_ocr.validation import CITIES, ITEMS, ItemInfo, NameMatch, match_city, match_item, validate


def test_exact_city_name_matches_with_full_score() -> None:
    match = match_city("Boston")

    assert match.matched == "Boston"
    assert match.score == 100


def test_city_misread_by_ocr_still_matches() -> None:
    match = match_city("Cape Tovvn")

    assert match.matched == "Cape Town"
    assert match.score is not None and 80 <= match.score < 100


def test_score_of_exactly_80_is_enough() -> None:
    # "ed" vs "edo": 2 * 2 matching characters / 5 characters = 80.
    match = match_city("Ed")

    assert match.matched == "Edo"
    assert match.score == 80


def test_below_80_gives_no_city_but_keeps_the_score() -> None:
    # "tun" vs "tunis": 2 * 3 / 8 = 75.
    match = match_city("Tun")

    assert match.matched is None
    assert match.score == 75


def test_text_that_is_no_city_gives_no_city() -> None:
    match = match_city("Our establishment")

    assert match.matched is None


@pytest.mark.parametrize("raw", ["St. George's", "St. George’s", "st. george's", "St.  George's "])
def test_apostrophe_style_case_and_whitespace_do_not_matter(raw: str) -> None:
    match = match_city(raw)

    assert match.matched == "St. George’s"
    assert match.score == 100


@pytest.mark.parametrize("raw", [None, "", "   "])
def test_empty_read_gives_no_city_and_no_score(raw: str | None) -> None:
    assert match_city(raw) == NameMatch(None, None)


def test_cities_are_the_40_from_the_readme() -> None:
    assert len(CITIES) == len(set(CITIES)) == 40
    assert {"Nassau", "St. George’s", "Athens", "Santo Domingo", "Rio de Janeiro"} <= set(CITIES)


def test_items_are_the_20_goods_with_weight_and_base_price_unset() -> None:
    assert sorted(ITEMS) == [
        "Agate", "Alcohol", "Bananas", "Carpets", "Cloth", "Diamonds", "Dye", "Firearms", "Fish", "Gold",
        "Leather", "Meat", "Medicine", "Paper", "Peanuts", "Pearls", "Porcelain", "Tea Leaves", "Tin", "Tobacco",
    ]  # fmt: skip
    assert all(info == ItemInfo(weight=None, base_price=None) for info in ITEMS.values())


def test_item_names_match_like_cities() -> None:
    assert match_item("tea  leaves") == NameMatch("Tea Leaves", 100)
    assert match_item("Tobaco").matched == "Tobacco"
    assert match_item("Dy") == NameMatch("Dye", 80)  # 2 * 2 / 5
    assert match_item("Me") == NameMatch(None, 66.7)  # 2 * 2 / 6 against "Meat"


# Validation of what was read: warnings only, values untouched.

TABLE = {"Diamonds": ItemInfo(weight=80, base_price=1200), "Dye": ItemInfo()}
"""A test item table: Diamonds filled in, Dye still unset."""


def diamonds_card(**fields: object) -> MarketCard:
    """A Diamonds card at 102% that agrees with ``TABLE``; ``fields`` override."""
    values: dict[str, object] = {
        "item_raw": "Diamonds", "item_matched": "Diamonds", "item_score": 100.0,
        "price": 1224, "price_pct": 102, "weight": 80,
    }  # fmt: skip
    values.update(fields)
    return MarketCard.model_validate(values)


def test_card_consistent_with_the_item_table_gets_no_warnings() -> None:
    card = diamonds_card()

    validate(card, TABLE)

    assert card.warnings == []


def test_weight_that_differs_from_the_items_weight_is_flagged_and_kept() -> None:
    card = diamonds_card(weight=30)

    validate(card, TABLE)

    assert card.weight == 30
    assert card.warnings == ["weight 30 is not the item table's 80 for Diamonds; misread or wrong item match"]


def test_price_off_by_more_than_2_percent_is_flagged_and_kept() -> None:
    # 1200 * 102% = 1224; 1254 is 2.5% above it.
    card = diamonds_card(price=1254)

    validate(card, TABLE)

    assert card.price == 1254
    assert card.warnings == [
        "price 1254 is not within 2% of 1224 (base price 1200 for Diamonds at 102%); misread price or percentage"
    ]


@pytest.mark.parametrize("price", [1200, 1224, 1248])  # 1224 -1.96%, exact, +1.96%
def test_price_within_2_percent_is_accepted(price: int) -> None:
    card = diamonds_card(price=price)

    validate(card, TABLE)

    assert card.warnings == []


def test_unset_table_entries_skip_the_item_table_checks() -> None:
    card = MarketCard(item_raw="Dye", item_matched="Dye", price=5000, price_pct=100, weight=999)

    validate(card, TABLE)

    assert card.warnings == []


def test_unmatched_item_skips_the_item_table_checks() -> None:
    card = diamonds_card(item_raw="Dlxmxnds", item_matched=None, item_score=60.0, price=9, weight=1)

    validate(card, TABLE)

    assert card.warnings == []


def test_popup_good_gets_the_price_check() -> None:
    good = PricedGood(item_raw="Diamonds", item_matched="Diamonds", price=1300, price_pct=102)

    validate(good, TABLE)

    assert good.price == 1300
    assert good.warnings == [
        "price 1300 is not within 2% of 1224 (base price 1200 for Diamonds at 102%); misread price or percentage"
    ]


def test_the_hardcoded_item_table_is_used_by_default() -> None:
    # ITEMS is still empty, so only plausibility could warn, and these values are plausible.
    card = MarketCard(item_raw="Diamonds", item_matched="Diamonds", price=1, price_pct=100, weight=1)

    validate(card)

    assert card.warnings == []


def test_price_of_zero_is_flagged_and_kept_even_without_an_item_match() -> None:
    good = PricedGood(item_raw="Dlxmxnds", price=0, price_pct=100)

    validate(good, TABLE)

    assert good.price == 0
    assert good.warnings == ["price 0 is not a positive number; misread"]


def test_weight_of_zero_is_flagged_and_kept() -> None:
    card = MarketCard(item_raw="Dye", item_matched="Dye", price=120, price_pct=100, weight=0)

    validate(card, TABLE)

    assert card.weight == 0
    assert card.warnings == ["weight 0 is not a positive number; misread"]


@pytest.mark.parametrize("pct", [84, 111, 0])
def test_percentage_outside_the_plausible_range_is_flagged_and_kept(pct: int) -> None:
    good = PricedGood(item_raw="Dye", item_matched="Dye", price=120, price_pct=pct)

    validate(good, TABLE)

    assert good.price_pct == pct
    assert good.warnings == [f"price percentage {pct}% is outside the plausible 85-110%; misread"]


@pytest.mark.parametrize("pct", [85, 110])
def test_percentage_at_the_ends_of_the_plausible_range_is_accepted(pct: int) -> None:
    good = PricedGood(item_raw="Dye", item_matched="Dye", price=120, price_pct=pct)

    validate(good, TABLE)

    assert good.warnings == []
