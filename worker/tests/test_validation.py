"""Seam B: fuzzy matching and validation of what OCR read against the rules file, no engine needed."""

import json
from pathlib import Path
from typing import Any

import pytest

from conftest import GROUND_TRUTH, LANGUAGES, shown_names, without_accents, write_rules

from uncharted_waters_ocr.models import MarketCard, PricedGood
from uncharted_waters_ocr.rules import Rules, default_rules, load_rules
from uncharted_waters_ocr.validation import NameMatch, match_city, match_item, validate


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


def test_item_names_match_like_cities() -> None:
    assert match_item("tea  leaves") == NameMatch("Tea Leaves", 100)
    assert match_item("Tobaco").matched == "Tobacco"
    assert match_item("Dy") == NameMatch("Dye", 80)  # 2 * 2 / 5
    assert match_item("Me") == NameMatch(None, 66.7)  # 2 * 2 / 6 against "Meat"


@pytest.mark.parametrize("language", LANGUAGES)
def test_every_name_of_a_language_is_matched_with_and_without_its_accents(language: dict[str, Any]) -> None:
    rules = default_rules().in_language(language["code"])

    for name, shown in shown_names(language, "cities").items():
        assert match_city(shown, rules) == NameMatch(name, 100)
        assert match_city(without_accents(shown), rules) == NameMatch(name, 100)
    for name, shown in shown_names(language, "items").items():
        assert match_item(shown, rules) == NameMatch(name, 100)
        assert match_item(without_accents(shown), rules) == NameMatch(name, 100)


def test_accents_that_ocr_adds_do_not_matter() -> None:
    assert match_city("Nässaú") == NameMatch("Nassau", 100)


@pytest.mark.parametrize(("language", "raw", "item"), [("pl", "Zloto", "Gold"), ("tr", "Altin", "Gold")])
def test_letters_that_are_no_accented_forms_count_as_their_plain_ones(language: str, raw: str, item: str) -> None:
    # The game shows "Złoto" and "Altın".
    assert match_item(raw, default_rules().in_language(language)) == NameMatch(item, 100)


def test_names_are_matched_only_in_the_language_of_the_rules() -> None:
    german = default_rules().in_language("de")

    assert match_item("Achat", german).matched == "Agate"
    assert match_item("Achat").matched is None
    assert match_item("Leather", german).matched is None
    assert match_city("Athen", german).matched == "Athens"


def test_a_good_of_one_language_is_none_in_another_that_has_the_word_as_a_label() -> None:
    # "Achat" is Agate in German, and the button "Purchase" in French.
    french = default_rules().in_language("fr")

    assert match_item("Achat", french).matched is None
    assert match_item("Agate", french).matched == "Agate"


@pytest.mark.parametrize("ending", ["…", "...", "..", "."])
@pytest.mark.parametrize(
    ("language", "visible", "item"),
    [
        ("es", "Armas de", "Firearms"),
        ("de", "Schusswa", "Firearms"),
        ("de", "Schu", "Firearms"),
        ("de", "Schuswa", "Firearms"),  # with a misread letter
        ("de", "Erdnu", "Peanuts"),
        ("fr", "Feuilles d", "Tea Leaves"),
        ("pl", "Liście", "Tea Leaves"),
        ("pl", "Broń p", "Firearms"),
        ("pt", "Armas de", "Firearms"),
        ("pt", "Folhas de", "Tea Leaves"),
        ("it", "Armi da", "Firearms"),
        ("tr", "Ateşli", "Firearms"),
        ("tr", "Atesii", "Firearms"),  # as it was read in a recording
        ("ro", "Arme de", "Firearms"),
        ("ro", "Frunze de", "Tea Leaves"),
        ("nl", "Vuurwap", "Firearms"),
    ],
)
def test_cut_off_good_names_are_matched_in_other_languages(language: str, visible: str, ending: str, item: str) -> None:
    assert match_item(visible + ending, default_rules().in_language(language)).matched == item


@pytest.mark.parametrize("ending", ["…", "...", "..", "."])
def test_cut_off_name_that_two_italian_goods_begin_with_is_not_matched(ending: str) -> None:
    italian = default_rules().in_language("it")

    assert match_item("Car" + ending, italian).matched is None
    assert match_item("Carn" + ending, italian).matched == "Meat"
    assert match_item("Cart" + ending, italian).matched == "Paper"


def test_threshold_comes_from_the_rules(tmp_path: Path) -> None:
    strict = load_rules(write_rules(tmp_path, name_match_threshold=90))

    assert match_city("Cape Tovvn", strict) == NameMatch(None, match_city("Cape Tovvn").score)
    assert match_city("Cape Town", strict).matched == "Cape Town"


def test_names_come_from_the_rules(tmp_path: Path) -> None:
    items = [{"name": "Rum", "weight": 9, "base_price": 120}]
    rules = load_rules(write_rules(tmp_path, cities=["Tortuga"], items=items))

    assert match_city("Tortuga", rules).matched == "Tortuga"
    assert match_city("Boston", rules).matched is None
    assert match_item("Rum", rules).matched == "Rum"


# Good names that the game cuts off.


@pytest.mark.parametrize("ending", ["…", ".", "..", "...", " …", " ..."])
@pytest.mark.parametrize(
    ("visible", "item"),
    [
        ("Fir", "Firearms"),
        ("Firear", "Firearms"),
        ("Firearm", "Firearms"),
        ("Pean", "Peanuts"),
        ("Pear", "Pearls"),
        ("Tea", "Tea Leaves"),
        ("Tea L", "Tea Leaves"),
        ("PORCE", "Porcelain"),
    ],
)
def test_cut_off_good_name_matches_by_its_beginning(visible: str, ending: str, item: str) -> None:
    assert match_item(visible + ending) == NameMatch(item, 100)


@pytest.mark.parametrize(
    ("raw", "item"), [("Firoar…", "Firearms"), ("Fiream...", "Firearms"), ("Tobbc…", "Tobacco"), ("Porcl.", "Porcelain")]
)
def test_wrong_letter_in_a_cut_off_name_is_forgiven(raw: str, item: str) -> None:
    match = match_item(raw)

    assert match.matched == item
    assert match.score is not None and 80 <= match.score < 100


@pytest.mark.parametrize("raw", ["Pea…", "Pea.", "Pea...", "Peanl…"])
def test_cut_off_name_that_fits_several_goods_is_not_matched(raw: str) -> None:
    assert match_item(raw).matched is None


@pytest.mark.parametrize("raw", ["Fi…", "Dy.", "Go...", "F…", "…", "..."])
def test_cut_off_name_with_fewer_than_three_letters_is_not_matched(raw: str) -> None:
    assert match_item(raw).matched is None


@pytest.mark.parametrize("raw", ["Xqzvwk…", "Firxxx..."])
def test_cut_off_name_that_fits_no_good_is_not_matched(raw: str) -> None:
    match = match_item(raw)

    assert match.matched is None
    assert match.score is not None and match.score < 80


def test_beginning_without_an_ending_that_shows_the_cut_is_not_matched() -> None:
    assert match_item("Fire").matched is None


def items_rules(tmp_path: Path, *names: str) -> Rules:
    return load_rules(write_rules(tmp_path, items=[{"name": n, "weight": None, "base_price": None} for n in names]))


def test_good_whose_name_is_shorter_than_the_visible_part_does_not_fit(tmp_path: Path) -> None:
    # "por" vs "or" scores 80, but "Or" can't be what was cut off after "Por".
    assert match_item("Por…", items_rules(tmp_path, "Or", "Porcelaine")) == NameMatch("Porcelaine", 100)


def test_full_name_followed_by_a_stray_full_stop_still_matches(tmp_path: Path) -> None:
    # "pelle" and "perle" score 80 against each other, so as a beginning it would fit both.
    rules = items_rules(tmp_path, "Pelle", "Perle", "Or")

    assert match_item("Pelle.", rules) == NameMatch("Pelle", 100)
    assert match_item("Or.", rules) == NameMatch("Or", 100)
    assert match_item("Pelle…", rules).matched is None
    assert match_item("Pper.").matched == "Paper"


def test_before_a_single_full_stop_the_better_of_full_name_and_beginning_counts(tmp_path: Path) -> None:
    rules = items_rules(tmp_path, "Leer", "Vlees", "Obat", "Batu Akik")

    assert match_item("Vleer.", rules).matched == "Leer"  # 89 in full, 80 as the beginning of Vlees
    assert match_item("Bat.", rules).matched == "Batu Akik"  # 100 as its beginning, 86 as Obat in full
    assert match_item("Vleer…", rules).matched == "Vlees"


@pytest.mark.parametrize("raw", ["Loath.", "Leoth."])
def test_single_full_stop_does_not_decide_between_goods_that_fit_equally_well(raw: str) -> None:
    # 80 as Cloth in full, and 80 as the beginning of Leather.
    assert match_item(raw).matched is None


def test_full_name_that_another_name_begins_with_is_not_guessed(tmp_path: Path) -> None:
    assert match_item("Tin.", items_rules(tmp_path, "Tin", "Tin Ore")).matched is None


def test_threshold_of_a_cut_off_name_comes_from_the_rules(tmp_path: Path) -> None:
    strict = load_rules(write_rules(tmp_path, name_match_threshold=90))

    assert match_item("Firoar…", strict).matched is None
    assert match_item("Firear…", strict).matched == "Firearms"


def test_cut_off_city_name_is_matched_as_a_full_one() -> None:
    assert match_city("Alexan…").matched is None
    assert match_city("Panama...").matched is None


# Validation of what was read: warnings only, values untouched.


@pytest.fixture
def rules(tmp_path: Path) -> Rules:
    """Test rules: Diamonds known, Dye entirely unknown, Silk with only a base price."""
    items = [
        {"name": "Diamonds", "weight": 80, "base_price": 1200},
        {"name": "Dye", "weight": None, "base_price": None},
        {"name": "Silk", "weight": None, "base_price": 600},
    ]
    return load_rules(write_rules(tmp_path, items=items, stock={"min": 1, "max": 99999}))


def diamonds_card(**fields: object) -> MarketCard:
    """A Diamonds card at 102% that agrees with ``rules``; ``fields`` override."""
    values: dict[str, object] = {
        "item_raw": "Diamonds", "item_matched": "Diamonds", "item_score": 100.0,
        "price": 1224, "price_pct": 102, "weight": 80,
    }  # fmt: skip
    values.update(fields)
    return MarketCard.model_validate(values)


def test_card_consistent_with_the_rules_gets_no_warnings(rules: Rules) -> None:
    card = diamonds_card()

    validate(card, rules)

    assert card.warnings == []


def test_weight_that_differs_from_the_items_weight_is_flagged_and_kept(rules: Rules) -> None:
    card = diamonds_card(weight=30)

    validate(card, rules)

    assert card.weight == 30
    assert card.warnings == ["weight 30 is not the rules' 80 for Diamonds; misread or wrong item match"]


@pytest.mark.parametrize("price", [1218, 1224, 1229])  # 101.5, 102.0, 102.42% of 1200
def test_price_whose_percentage_rounds_to_the_shown_one_is_consistent(rules: Rules, price: int) -> None:
    card = diamonds_card(price=price)

    validate(card, rules)

    assert card.warnings == []


def test_price_off_by_one_digit_is_flagged_and_kept(rules: Rules) -> None:
    # 1234 instead of 1224: 102.83% of 1200, which the game would show as 103%.
    card = diamonds_card(price=1234)

    validate(card, rules)

    assert card.price == 1234
    assert card.warnings == [
        "price 1234 is 103% of the base price 1200 for Diamonds, not the 102% read; misread price or percentage"
    ]


def test_percentage_off_by_one_digit_is_flagged_and_kept(rules: Rules) -> None:
    card = diamonds_card(price_pct=108)

    validate(card, rules)

    assert card.price_pct == 108
    assert card.warnings == [
        "price 1224 is 102% of the base price 1200 for Diamonds, not the 108% read; misread price or percentage"
    ]


@pytest.mark.parametrize(
    ("price", "pct", "consistent"),
    [
        # 101.5% of 800 exactly: the game shows 101%, and other halves rounded up.
        (812, 100, False), (812, 101, True), (812, 102, True), (812, 103, False),
        # 101.375% and 101.625%: just beside the half, only one percentage fits.
        (811, 101, True), (811, 102, False), (813, 101, False), (813, 102, True),
    ],
)  # fmt: skip
def test_exact_halves_fit_both_percentages_beside_them(price: int, pct: int, consistent: bool) -> None:
    card = MarketCard(item_raw="Porcelain", item_matched="Porcelain", price=price, price_pct=pct, weight=57)
    good = PricedGood(item_raw="Porcelain", item_matched="Porcelain", price=price, price_pct=pct)

    validate(card)
    validate(good)

    assert (card.warnings == []) is consistent, card.warnings
    assert (good.warnings == []) is consistent, good.warnings


@pytest.mark.parametrize(
    ("price", "consistent"), [(10048, False), (10049, True), (10151, True), (10152, False)]
)
def test_a_percentage_may_be_0_51_away_from_the_calculated_one(tmp_path: Path, price: int, consistent: bool) -> None:
    # With this base price, a price is its percentage in hundredths.
    fine = load_rules(write_rules(tmp_path, items=[{"name": "Silk", "weight": None, "base_price": 10000}]))
    good = PricedGood(item_raw="Silk", item_matched="Silk", price=price, price_pct=101)

    validate(good, fine)

    assert (good.warnings == []) is consistent, good.warnings


def test_unknown_weight_and_base_price_skip_their_checks(rules: Rules) -> None:
    card = MarketCard(item_raw="Dye", item_matched="Dye", price=5000, price_pct=100, weight=999)

    validate(card, rules)

    assert card.warnings == []


def test_unknown_weight_skips_only_the_weight_check(rules: Rules) -> None:
    card = MarketCard(item_raw="Silk", item_matched="Silk", price=700, price_pct=100, weight=999)

    validate(card, rules)

    assert card.warnings == [
        "price 700 is 117% of the base price 600 for Silk, not the 100% read; misread price or percentage"
    ]


def test_porcelain_is_checked_against_the_bundled_rules() -> None:
    seen = MarketCard(item_raw="Porcelain", item_matched="Porcelain", price=829, price_pct=104, weight=57)
    misread = MarketCard(item_raw="Porcelain", item_matched="Porcelain", price=300, price_pct=100, weight=30)

    validate(seen)
    validate(misread)

    assert seen.warnings == []
    assert [w.split(" ")[0] for w in misread.warnings] == ["price", "weight"], misread.warnings


def test_unmatched_item_skips_the_item_checks(rules: Rules) -> None:
    card = diamonds_card(item_raw="Dlxmxnds", item_matched=None, item_score=60.0, price=9, weight=1)

    validate(card, rules)

    assert card.warnings == []


def test_popup_good_gets_the_price_check(rules: Rules) -> None:
    good = PricedGood(item_raw="Diamonds", item_matched="Diamonds", price=1300, price_pct=102)

    validate(good, rules)

    assert good.price == 1300
    assert good.warnings == [
        "price 1300 is 108% of the base price 1200 for Diamonds, not the 102% read; misread price or percentage"
    ]


def test_the_bundled_rules_are_used_by_default() -> None:
    card = MarketCard(item_raw="Diamonds", item_matched="Diamonds", price=1224, price_pct=102, weight=30)

    validate(card)

    assert card.warnings == ["weight 30 is not the rules' 80 for Diamonds; misread or wrong item match"]


def test_price_of_zero_is_flagged_and_kept_even_without_an_item_match(rules: Rules) -> None:
    good = PricedGood(item_raw="Dlxmxnds", price=0, price_pct=100)

    validate(good, rules)

    assert good.price == 0
    assert good.warnings == ["price 0 is not a positive number; misread"]


def test_weight_of_zero_is_flagged_and_kept(rules: Rules) -> None:
    card = MarketCard(item_raw="Dye", item_matched="Dye", price=120, price_pct=100, weight=0)

    validate(card, rules)

    assert card.weight == 0
    assert card.warnings == ["weight 0 is not a positive number; misread"]


@pytest.mark.parametrize("pct", [83, 111, 0])
def test_percentage_outside_the_plausible_range_is_flagged_and_kept(rules: Rules, pct: int) -> None:
    good = PricedGood(item_raw="Dye", item_matched="Dye", price=120, price_pct=pct)

    validate(good, rules)

    assert good.price_pct == pct
    assert good.warnings == [f"price percentage {pct}% is outside the plausible 84-110%; misread"]


@pytest.mark.parametrize("pct", [84, 110])
def test_percentage_at_the_ends_of_the_plausible_range_is_accepted(rules: Rules, pct: int) -> None:
    good = PricedGood(item_raw="Dye", item_matched="Dye", price=120, price_pct=pct)

    validate(good, rules)

    assert good.warnings == []


def test_bananas_at_84_percent_are_accepted(rules: Rules) -> None:
    # Seen in the game: 42 (84%), the lowest percentage known so far.
    good = PricedGood(item_raw="Bananas", item_matched="Bananas", price=42, price_pct=84)

    validate(good, rules)

    assert good.warnings == []


def test_plausible_range_comes_from_the_rules(tmp_path: Path) -> None:
    wide = load_rules(write_rules(tmp_path, price_pct={"min": 50, "max": 150}))
    good = PricedGood(item_raw="Porcelain", item_matched="Porcelain", price=1120, price_pct=140)

    validate(good, wide)

    assert good.warnings == []


@pytest.mark.parametrize("stock", [1, 99999])
def test_stock_within_the_rules_limits_is_accepted(rules: Rules, stock: int) -> None:
    card = diamonds_card(stock=stock, sold_out=False)

    validate(card, rules)

    assert card.warnings == []


@pytest.mark.parametrize("stock", [100000, 1650000])
def test_stock_above_the_rules_limits_is_flagged_and_kept(rules: Rules, stock: int) -> None:
    card = diamonds_card(stock=stock, sold_out=False)

    validate(card, rules)

    assert card.stock == stock
    assert card.warnings == [f"stock {stock} is outside the plausible 1-99999; misread"]


def test_sold_out_card_with_stock_0_is_accepted(rules: Rules) -> None:
    card = diamonds_card(stock=0, sold_out=True)

    validate(card, rules)

    assert card.warnings == []


def test_stock_0_read_as_a_number_is_flagged_and_kept(rules: Rules) -> None:
    # The game shows "Sold out" instead of 0, so a 0 read off the icon is a misread.
    card = diamonds_card(stock=0, sold_out=False)

    validate(card, rules)

    assert card.stock == 0
    assert card.warnings == ["stock 0 is outside the plausible 1-99999 and the card isn't sold out; misread"]


def labelled_readings() -> list[MarketCard | PricedGood]:
    """Every card and popup good in the hand-labelled ground truth of the tracked test images."""
    readings: list[MarketCard | PricedGood] = []
    for path in sorted(GROUND_TRUTH.glob("*.json")):
        truth = json.loads(path.read_text(encoding="utf-8"))
        readings += [MarketCard.model_validate(card) for card in truth.get("cards", [])]
        readings += [PricedGood.model_validate(g) for row in truth.get("city_rows", []) for g in row["goods"]]
    return readings


def test_every_labelled_reading_passes_the_bundled_rules() -> None:
    readings = labelled_readings()
    checked = [r for r in readings if r.item_matched is not None and r.price and r.price_pct]
    assert len(checked) >= 80, "the ground truth should hold the example readings"

    for reading in readings:
        validate(reading)

    assert [(r.item_matched, r.price, r.price_pct, r.warnings) for r in readings if r.warnings] == []
