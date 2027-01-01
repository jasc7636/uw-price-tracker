"""Seam B: OCR text lines of a market card's text area in, typed card fields out; no engine needed."""

from pathlib import Path
from typing import Any

import pytest

from conftest import LANGUAGES, bundled_rules_data, shown_names, without_accents, write_rules

from uncharted_waters_ocr.ocr import Box, TextLine
from uncharted_waters_ocr.parsing import market_card_from_lines, parse_stock
from uncharted_waters_ocr.rules import default_rules, load_rules

ROW_HEIGHT = 30


def rows(*texts: str, confidence: float = 0.9) -> list[TextLine]:
    """One TextLine per text, stacked top to bottom like the lines of a card."""
    return [
        TextLine(text, Box(0, i * ROW_HEIGHT, 12 * len(text), ROW_HEIGHT - 6), confidence)
        for i, text in enumerate(texts)
    ]


def test_complete_purchase_card() -> None:
    card = market_card_from_lines(rows("Diamonds", "Price 1222 (102%)", "Weight 80"))

    assert card is not None
    assert (card.item_raw, card.item_matched, card.item_score) == ("Diamonds", "Diamonds", 100)
    assert (card.price, card.price_pct, card.weight) == (1222, 102, 80)
    assert card.partial is False
    assert card.confidence == {"item": 0.9, "price": 0.9, "price_pct": 0.9, "weight": 0.9}


def test_sell_card_profit_line_is_ignored() -> None:
    card = market_card_from_lines(rows("Firearms", "Price 1167 (106%)", "Profit +12.4%", "Weight 100"))

    assert card is not None
    assert (card.item_matched, card.price, card.price_pct, card.weight) == ("Firearms", 1167, 106, 100)


def test_misread_labels_still_anchor_their_lines() -> None:
    card = market_card_from_lines(rows("Pearls", "Prlce 813 (108%)", "Proflt +4.6%", "Welght 68"))

    assert card is not None
    assert (card.price, card.price_pct, card.weight) == (813, 108, 68)


def test_label_glued_to_its_number() -> None:
    card = market_card_from_lines(rows("Agate", "Price1030(103%)", "Weight100"))

    assert card is not None
    assert (card.price, card.price_pct, card.weight) == (1030, 103, 100)


def test_digit_lookalikes_are_fixed_inside_numbers_only() -> None:
    card = market_card_from_lines(rows("Cloth", "Price 1O3O (lO3%)", "Weight l00"))

    assert card is not None
    assert card.item_raw == "Cloth"
    assert (card.price, card.price_pct, card.weight) == (1030, 103, 100)


@pytest.mark.parametrize(
    ("price_line", "pct"),
    [("Price 472 (9496)", 94), ("Price 472 (10896)", 108), ("Price 472(9496)", 94), ("Price 472 (9496", 94)],
)
def test_percent_sign_read_as_96(price_line: str, pct: int) -> None:
    # RapidOCR reads a small "%" as "96": no percentage has four or five digits.
    card = market_card_from_lines(rows("Tobacco", price_line, "Weight 50"))

    assert card is not None
    assert (card.price, card.price_pct) == (472, pct)


@pytest.mark.parametrize("price_line", ["Price 472 (96)", "Price 472 (996)", "Price 472 (9496%)"])
def test_a_percentage_ending_in_96_is_left_alone_when_it_could_be_one(price_line: str) -> None:
    card = market_card_from_lines(rows("Tobacco", price_line, "Weight 50"))

    assert card is not None
    assert card.price_pct == int(price_line.split("(")[1].rstrip("%)"))


@pytest.mark.parametrize(
    ("price_line", "price"),
    [
        ("Price 1.084K (99%)", 1084),
        ("Price 1.084K(99%)", 1084),
        ("Price 1.08K (99%)", 1080),
        ("Price 1.1K (99%)", 1100),
        ("Price 1,084K (99%)", 1084),
        ("Price 1.084k (99%)", 1084),
        ("Price 1.084 K (99%)", 1084),
    ],
)
def test_price_in_thousands(price_line: str, price: int) -> None:
    # Some screens abbreviate prices of 1000 and up like stocks: "1.084K" is 1084.
    card = market_card_from_lines(rows("Firearms", price_line, "Weight 100"))

    assert card is not None
    assert (card.price, card.price_pct, card.weight) == (price, 99, 100)


@pytest.mark.parametrize("price_line", ["Price 1222 (102%", "Price 1222 102 %", "Price 1222 (102 %)", "Price 1222 102%)"])
def test_malformed_percentages(price_line: str) -> None:
    card = market_card_from_lines(rows("Diamonds", price_line, "Weight 80"))

    assert card is not None
    assert (card.price, card.price_pct) == (1222, 102)


def test_line_order_fallback_when_labels_are_unreadable() -> None:
    card = market_card_from_lines(rows("Diamonds", "#$%& 1222 (102%)", "~~ 80"))

    assert card is not None
    assert (card.item_matched, card.price, card.price_pct, card.weight) == ("Diamonds", 1222, 102, 80)


def test_line_order_fallback_skips_the_profit_line() -> None:
    card = market_card_from_lines(rows("Dye", "319 (106%)", "+15.2%", "20"))

    assert card is not None
    assert (card.price, card.price_pct, card.weight) == (319, 106, 20)


def test_boxes_on_the_same_row_are_read_as_one_line() -> None:
    # RapidOCR may return a line as several boxes, in no particular order.
    lines = [
        TextLine("Price", Box(0, 30, 60, 24), 0.95),
        TextLine("(102%)", Box(130, 31, 70, 24), 0.85),
        TextLine("1222", Box(65, 29, 55, 24), 0.9),
        TextLine("Diamonds", Box(0, 0, 100, 24), 0.99),
        TextLine("Weight", Box(0, 60, 70, 24), 0.97),
        TextLine("80", Box(75, 61, 25, 24), 0.96),
    ]

    card = market_card_from_lines(lines)

    assert card is not None
    assert (card.item_matched, card.price, card.price_pct, card.weight) == ("Diamonds", 1222, 102, 80)
    assert card.confidence == {"item": 0.99, "price": 0.85, "price_pct": 0.85, "weight": 0.96}


def test_partial_card_without_name() -> None:
    # Weight 100 fits both Agate and Firearms: no name may be guessed from it.
    card = market_card_from_lines(rows("Price 1030 (103%)", "Weight 100"), partial=True)

    assert card is not None
    assert card.partial is True
    assert (card.item_raw, card.item_matched, card.item_score) == (None, None, None)
    assert (card.price, card.price_pct, card.weight) == (1030, 103, 100)
    assert "item" not in card.confidence


def test_partial_card_without_price() -> None:
    card = market_card_from_lines(rows("Tin"), partial=True)

    assert card is not None
    assert card.partial is True
    assert card.item_matched == "Tin"
    assert (card.price, card.price_pct, card.weight) == (None, None, None)
    assert set(card.confidence) == {"item"}


def test_partial_card_with_only_a_weight_is_dropped() -> None:
    assert market_card_from_lines(rows("Weight 80"), partial=True) is None


def test_card_with_nothing_readable_is_dropped() -> None:
    assert market_card_from_lines([]) is None
    assert market_card_from_lines(rows("~", "."), partial=True) is None


def test_item_name_below_the_threshold_keeps_raw_text_and_score() -> None:
    card = market_card_from_lines(rows("Qwerty", "Price 51 (102%)", "Weight 4"))

    assert card is not None
    assert card.item_raw == "Qwerty"
    assert card.item_matched is None
    assert card.item_score is not None and card.item_score < 80


def test_item_name_misread_by_ocr_still_matches() -> None:
    card = market_card_from_lines(rows("Diarnonds", "Price 1222 (102%)", "Weight 80"))

    assert card is not None
    assert card.item_raw == "Diarnonds"
    assert card.item_matched == "Diamonds"
    assert card.item_score is not None and 80 <= card.item_score < 100


def test_speck_beside_the_name_does_not_replace_it() -> None:
    # The thumbs-up badge in the card's corner can come out as a stray character.
    card = market_card_from_lines(rows("e", "Leather", "Price 171 (86%)", "Weight 16"))

    assert card is not None
    assert card.item_raw == "Leather"


def test_badge_read_as_a_digit_above_the_name_is_ignored() -> None:
    card = market_card_from_lines(rows("0", "Diamonds", "Price 1286 (107%)", "Profit +22%", "Weight 80"))

    assert card is not None
    assert (card.item_matched, card.price, card.price_pct, card.weight) == ("Diamonds", 1286, 107, 80)


def test_badge_digit_with_unreadable_labels() -> None:
    card = market_card_from_lines(rows("0", "Diamonds", "1286 (107%)", "+22%", "80"))

    assert card is not None
    assert (card.item_matched, card.price, card.price_pct, card.weight) == ("Diamonds", 1286, 107, 80)


def test_stray_letter_before_a_price_does_not_hide_it() -> None:
    card = market_card_from_lines(rows("Tin", "Price e331 (95%)", "Weight 25"))

    assert card is not None
    assert (card.price, card.price_pct) == (331, 95)


def test_lookalikes_inside_a_word_are_not_a_number() -> None:
    card = market_card_from_lines(rows("Toolbox", "Price 51 (102%)", "Weight 4"))

    assert card is not None
    assert card.item_raw == "Toolbox"
    assert card.price == 51


def test_overlapping_boxes_on_the_weight_line() -> None:
    # RapidOCR can detect a line as two overlapping boxes: the first cuts the
    # number short, the second repeats the end of the label.
    lines = [
        TextLine("Tobacco", Box(0, 0, 100, 24), 0.99),
        TextLine("Price 546 (109%)", Box(0, 30, 200, 24), 0.99),
        TextLine("Weight5", Box(0, 60, 90, 24), 0.95),
        TextLine("t 50", Box(70, 60, 45, 24), 0.84),
    ]

    card = market_card_from_lines(lines)

    assert card is not None
    assert card.weight == 50


@pytest.mark.parametrize("raw", ["Dye |", "Tin )", "| Tin ;", "Tea Leaves !"])
def test_specks_around_a_short_name_do_not_spoil_the_match(raw: str) -> None:
    card = market_card_from_lines(rows(raw, "Price 51 (102%)", "Weight 4"))

    assert card is not None
    assert card.item_raw == raw, "the raw text stays as read"
    assert card.item_matched == raw.strip("|;)! ")
    assert card.item_score == 100


@pytest.mark.parametrize("raw", ["Firear…", "Firear...", "Fir ..", "Fir.", "Fire .", "Fire... |", "| Firoar…"])
def test_cut_off_item_name_is_matched_and_kept_as_read(raw: str) -> None:
    card = market_card_from_lines(rows(raw, "Price 1122 (102%)", "Weight 100"))

    assert card is not None
    assert (card.item_raw, card.item_matched) == (raw, "Firearms")
    assert (card.price, card.price_pct, card.weight) == (1122, 102, 100)


def test_cut_off_item_name_that_fits_several_goods_is_not_inferred_from_price_and_weight() -> None:
    # Price, percentage and weight are those of Pearls, not of Peanuts.
    card = market_card_from_lines(rows("Pea…", "Price 813 (108%)", "Weight 68"))

    assert card is not None
    assert (card.item_raw, card.item_matched) == ("Pea…", None)
    assert (card.price, card.price_pct, card.weight) == (813, 108, 68)


@pytest.mark.parametrize("raw", ["Porce…", "Porce..."])
def test_cut_off_item_name_that_looks_like_a_label_is_a_name(raw: str) -> None:
    card = market_card_from_lines(rows(raw, "Price 864 (108%)", "Weight 57"))

    assert card is not None
    assert (card.item_matched, card.price, card.weight) == ("Porcelain", 864, 57)


@pytest.mark.parametrize("price", ["Prlce. 1222 (102%)", "Prlce 1222 (102%).", "Prlce 1222 (102%) ."])
def test_full_stop_on_a_labelled_line_does_not_make_it_a_cut_off_name(price: str) -> None:
    # "prlce" scores 80 against "price" and against "porce", the beginning of Porcelain.
    # Not in the game's order, so that only the label tells that this is the price.
    card = market_card_from_lines(rows("Diamonds", "Weight 80", price))

    assert card is not None
    assert (card.item_matched, card.price, card.price_pct, card.weight) == ("Diamonds", 1222, 102, 80)


@pytest.mark.parametrize("raw", ["Poice…", "Parce..."])
def test_misread_cut_off_name_as_close_to_a_label_is_a_name(raw: str) -> None:
    # "poice" scores 80 against "porce" and against "price", but has no number.
    card = market_card_from_lines(rows(raw, "Price 864 (108%)", "Weight 57"))

    assert card is not None
    assert (card.item_raw, card.item_matched) == (raw, "Porcelain")
    assert (card.price, card.price_pct, card.weight) == (864, 108, 57)


@pytest.mark.parametrize("raw", ["Fish .", "Clath .", "Tin . |"])
def test_speck_read_as_a_full_stop_after_a_full_name_does_not_spoil_the_match(raw: str) -> None:
    # "clath" scores 80 against Cloth, and as much against "leath", the beginning of Leather.
    card = market_card_from_lines(rows(raw, "Price 51 (102%)", "Weight 4"))

    assert card is not None
    assert card.item_raw == raw
    assert card.item_matched == {"Fish .": "Fish", "Clath .": "Cloth", "Tin . |": "Tin"}[raw]


def test_item_name_that_looks_like_a_label_is_a_name() -> None:
    # "Porce" scores 80 against "price", as high as a misread "Prlce".
    card = market_card_from_lines(rows("Porcelain", "Price 300 (100%)", "Weight 30"))

    assert card is not None
    assert (card.item_matched, card.price, card.weight) == ("Porcelain", 300, 30)


def test_digit_misread_inside_a_name_keeps_it_a_name() -> None:
    card = market_card_from_lines(rows("Diam0nds", "Price 1222 (102%)", "Weight 80"))

    assert card is not None
    assert (card.item_raw, card.item_matched) == ("Diam0nds", "Diamonds")


def test_last_letter_of_a_name_misread_as_a_digit_keeps_it_a_name() -> None:
    # RapidOCR reads the Turkish "Akik Taşı" as "Akik Ta1".
    card = market_card_from_lines(rows("Akik Ta1", "Fiyat 910 (91%)", "Ağırlık 100"), rules=default_rules().in_language("tr"))

    assert card is not None
    assert (card.item_raw, card.item_matched, card.price, card.price_pct, card.weight) == ("Akik Ta1", "Agate", 910, 91, 100)


def test_number_beside_a_word_that_looks_like_a_good_is_still_a_number() -> None:
    # "Pesc", a misread "Peso" (weight), is closer to "Pesce" (Fish).
    card = market_card_from_lines(rows("Tintura", "Prezzo 319 (106%)", "Pesc 20"), rules=default_rules().in_language("it"))

    assert card is not None
    assert (card.item_matched, card.price, card.weight) == ("Dye", 319, 20)


def test_digit_misread_inside_a_name_invents_no_numbers_without_labels() -> None:
    card = market_card_from_lines(rows("Diam0nds", "1222 (102%)", "80"))

    assert card is not None
    assert (card.item_matched, card.price, card.price_pct, card.weight) == ("Diamonds", 1222, 102, 80)


# --- Stock (the number on a Purchase card's icon) -------------------------------------


@pytest.mark.parametrize(
    ("text", "stock"),
    [
        ("598", 598),
        ("7465", 7465),  # older screenshots: under 10K as is
        ("7.465K", 7465),  # newer recordings: from 1K on with the suffix
        ("1.457K", 1457),
        ("3.5K", 3500),
        ("45.812K", 45812),
        ("12.248K", 12248),
        ("19.83K", 19830),  # the game drops trailing zeros
        ("10.7K", 10700),
        ("350K", 350000),
        ("1.65M", 1650000),
        ("1.0088M", 1008800),
        ("26.847M", 26847000),
        ("12M", 12000000),
    ],
)
def test_stock_with_and_without_suffix(text: str, stock: int) -> None:
    assert parse_stock(text) == stock


@pytest.mark.parametrize(
    ("text", "stock"),
    [
        (".39.987K", 39987),  # the fish's tail above the strip read as a dot
        ("39.987K.", 39987),
        (" 598 ", 598),
        ("45.812 K", 45812),
        ("45.812k", 45812),
        ("45,812K", 45812),  # a dot misread as a comma
        ("598.", 598),
        (".6135", 6135),  # a plain number has no decimal point to lose: the dot is a speck
        ("K598", 598),  # a speck read as the suffix letter, before the number
    ],
)
def test_stray_characters_around_the_stock(text: str, stock: int) -> None:
    assert parse_stock(text) == stock


@pytest.mark.parametrize(
    "text",
    [
        "",
        "   ",
        ".",
        "K",
        "KM",
        "45.812",  # decimals without their suffix: the K was lost, the size is unknown
        "45.8123K",  # more decimals than a K value has
        "1.2345678M",  # more decimals than an M value has
        "122248K",  # the dot of 12.248K read as a digit: past 999K the game shows M
        "1000M",
    ],
)
def test_unreadable_stock_is_none(text: str) -> None:
    assert parse_stock(text) is None


@pytest.mark.parametrize(
    "text",
    [
        ".12K",  # 45.812K with "45.8" hidden by the picture: the dot was its decimal point
        "..987K",  # 39.987K with "39" lost
        ",26K",
        "45812",  # 45.812K with dot and K lost: from 10K on the game uses the suffix
    ],
)
def test_stock_the_game_never_shows_is_none(text: str) -> None:
    assert parse_stock(text) is None


@pytest.mark.parametrize(("text", "stock"), [("9999", 9999), ("10K", 10000), ("1.5M", 1500000), ("0", 0)])
def test_stock_at_the_edges_of_the_display_format(text: str, stock: int) -> None:
    assert parse_stock(text) == stock


def test_lines_are_recognised_by_the_labels_of_the_rules(tmp_path: Path) -> None:
    english, *_ = bundled_rules_data()["languages"]
    labels = english["labels"] | {"price": "Kosten", "weight": "Gewicht"}
    rules = load_rules(write_rules(tmp_path, languages=[english | {"labels": labels}]))

    # Not in the game's order, so that only the labels tell the two apart.
    card = market_card_from_lines(rows("Diamonds", "Gewicht 80", "Kosten 1222 (102%)"), rules=rules)

    assert card is not None
    assert (card.price, card.price_pct, card.weight) == (1222, 102, 80)


@pytest.mark.parametrize("language", LANGUAGES)
def test_a_card_is_read_in_every_language(language: dict[str, Any]) -> None:
    rules = default_rules().in_language(language["code"])
    labels = language["labels"]
    dye = shown_names(language, "items")["Dye"]

    # The weight comes first, so that only the labels tell the two apart.
    lines = (dye, f"{labels['weight']} 20", f"{labels['price']} 319 (106%)")
    for texts in (lines, [without_accents(line) for line in lines]):
        card = market_card_from_lines(rows(*texts), rules=rules)

        assert card is not None
        assert (card.item_raw, card.item_matched, card.price, card.price_pct, card.weight) == (texts[0], "Dye", 319, 106, 20)


def test_the_indonesian_weight_is_recognised_with_its_colon() -> None:
    indonesian = default_rules().in_language("id")

    # Not in the game's order, so that only the label tells that this is the weight.
    card = market_card_from_lines(rows("Pewarna", "Berat: 20", "Harga 318 (106%)"), rules=indonesian)

    assert card is not None
    assert (card.item_matched, card.price, card.price_pct, card.weight) == ("Dye", 318, 106, 20)


def test_a_profit_without_a_known_label_is_recognised_by_its_form(tmp_path: Path) -> None:
    english, *_ = bundled_rules_data()["languages"]
    del english["labels"]["profit"]
    rules = load_rules(write_rules(tmp_path, languages=[english]))

    card = market_card_from_lines(rows("Dye", "Price 319 (106%)", "+15.2%", "Weight 20"), rules=rules)

    assert card is not None
    assert (card.price, card.price_pct, card.weight) == (319, 106, 20)


def test_item_names_are_matched_against_the_given_rules(tmp_path: Path) -> None:
    rules = load_rules(write_rules(tmp_path, items=[{"name": "Rum", "weight": 9, "base_price": 120}]))

    rum = market_card_from_lines(rows("Rum", "Price 120 (100%)", "Weight 9"), rules=rules)
    diamonds = market_card_from_lines(rows("Diamonds", "Price 1222 (102%)", "Weight 80"), rules=rules)

    assert rum is not None and rum.item_matched == "Rum"
    assert diamonds is not None and diamonds.item_matched is None
