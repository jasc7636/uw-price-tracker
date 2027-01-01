"""Seam B: OCR text lines of a Products Info goods cell in, a priced good (or nothing) out; no engine needed."""

from itertools import combinations, pairwise
from pathlib import Path
from typing import Any

import pytest

from conftest import LANGUAGES, bundled_rules_data, shown_names, without_accents, write_rules

from uncharted_waters_ocr.ocr import Box, TextLine
from uncharted_waters_ocr.parsing import priced_good_from_lines
from uncharted_waters_ocr.rules import default_rules, load_rules

ROW_HEIGHT = 30


def rows(*texts: str, confidence: float = 0.9) -> list[TextLine]:
    """One TextLine per text, stacked top to bottom like the lines of a goods cell."""
    return [
        TextLine(text, Box(0, i * ROW_HEIGHT, 12 * len(text), ROW_HEIGHT - 6), confidence)
        for i, text in enumerate(texts)
    ]


def test_priced_cell() -> None:
    good = priced_good_from_lines(rows("Leather", "214(107%)"))

    assert good is not None
    assert (good.item_raw, good.item_matched, good.item_score) == ("Leather", "Leather", 100)
    assert (good.price, good.price_pct) == (214, 107)
    assert good.confidence == {"item": 0.9, "price": 0.9, "price_pct": 0.9}
    assert good.warnings == []


def test_priced_cell_with_a_two_word_name() -> None:
    good = priced_good_from_lines(rows("Tea Leaves", "432 (96%)"))

    assert good is not None
    assert (good.item_matched, good.price, good.price_pct) == ("Tea Leaves", 432, 96)


def test_price_and_percentage_read_as_separate_boxes() -> None:
    lines = [
        TextLine("Meat", Box(0, 0, 50, 24), 0.95),
        TextLine("96", Box(0, 30, 24, 24), 0.9),
        TextLine("(107%)", Box(26, 31, 70, 24), 0.7),
    ]

    good = priced_good_from_lines(lines)

    assert good is not None
    assert (good.item_matched, good.price, good.price_pct) == ("Meat", 96, 107)
    assert good.confidence == {"item": 0.95, "price": 0.7, "price_pct": 0.7}


@pytest.mark.parametrize("price_line", ["96(107%", "96 (1O7%)", "96(107 %)", "96 107%)", "96(107%).", "96(l07%)"])
def test_priced_cell_with_a_noisy_percentage(price_line: str) -> None:
    good = priced_good_from_lines(rows("Meat", price_line))

    assert good is not None
    assert (good.item_matched, good.price, good.price_pct) == ("Meat", 96, 107)


@pytest.mark.parametrize("second_line", ["Specialties", "Speclalties", "Specialtles", "specialties."])
def test_specialties_cell_is_skipped(second_line: str) -> None:
    assert priced_good_from_lines(rows("Leather", second_line)) is None


@pytest.mark.parametrize("texts", [("Shareable", "goods"), ("Shareable goods",), ("Sharcable", "goods"), ("goods",)])
def test_shareable_goods_placeholder_is_skipped(texts: tuple[str, ...]) -> None:
    assert priced_good_from_lines(rows(*texts)) is None


def test_cell_with_nothing_read_is_skipped() -> None:
    assert priced_good_from_lines([]) is None


def test_cut_off_cell_showing_only_the_price_keeps_it_without_a_name() -> None:
    good = priced_good_from_lines(rows("214(107%)"), partial=True)

    assert good is not None
    assert (good.item_raw, good.item_matched, good.item_score) == (None, None, None)
    assert (good.price, good.price_pct) == (214, 107)


def test_cut_off_cell_showing_only_a_name_is_skipped() -> None:
    # The hidden line may have said "Specialties": nothing shows the cell is priced.
    assert priced_good_from_lines(rows("Leather"), partial=True) is None


def test_uncut_cell_with_an_unreadable_price_keeps_the_name_with_a_warning() -> None:
    good = priced_good_from_lines(rows("Leather", "~~ ~"))

    assert good is not None
    assert (good.item_matched, good.price, good.price_pct) == ("Leather", None, None)
    assert any("price" in warning for warning in good.warnings), good.warnings


def test_uncut_cell_with_only_a_name_is_skipped() -> None:
    # The second line wasn't read at all: priced or Specialties can't be told.
    assert priced_good_from_lines(rows("Leather")) is None


def test_percentage_without_its_price_is_kept() -> None:
    good = priced_good_from_lines(rows("Leather", "(107%)"))

    assert good is not None
    assert (good.item_matched, good.price, good.price_pct) == ("Leather", None, 107)


def test_misread_item_name_still_matches() -> None:
    good = priced_good_from_lines(rows("Leathcr", "214(107%)"))

    assert good is not None
    assert (good.item_raw, good.item_matched) == ("Leathcr", "Leather")
    assert good.item_score is not None and good.item_score >= 80


@pytest.mark.parametrize("raw", ["Firear…", "Firear...", "Fire..", "Fir.", "Fire ... |", "Firoar…"])
def test_cut_off_item_name_is_matched_and_kept_as_read(raw: str) -> None:
    good = priced_good_from_lines(rows(raw, "1187(108%)"))

    assert good is not None
    assert (good.item_raw, good.item_matched) == (raw, "Firearms")
    assert (good.price, good.price_pct) == (1187, 108)


@pytest.mark.parametrize("raw", ["Pea…", "Pea...", "Fi…"])
def test_ambiguous_or_too_short_item_name_keeps_only_its_raw_text(raw: str) -> None:
    good = priced_good_from_lines(rows(raw, "1187(108%)"))

    assert good is not None
    assert (good.item_raw, good.item_matched) == (raw, None)
    assert (good.price, good.price_pct) == (1187, 108)


def test_cut_off_name_over_specialties_is_skipped() -> None:
    assert priced_good_from_lines(rows("Firear…", "Specialties")) is None


def test_item_names_are_matched_against_the_given_rules(tmp_path: Path) -> None:
    rules = load_rules(write_rules(tmp_path, items=[{"name": "Silk", "weight": None, "base_price": 600}]))

    silk = priced_good_from_lines(rows("Silk", "612(102%)"), rules=rules)
    leather = priced_good_from_lines(rows("Leather", "214(107%)"), rules=rules)

    assert silk is not None and (silk.item_matched, silk.price, silk.price_pct) == ("Silk", 612, 102)
    assert leather is not None and leather.item_matched is None


def test_cells_without_a_price_are_recognised_by_the_labels_of_the_rules(tmp_path: Path) -> None:
    english, *_ = bundled_rules_data()["languages"]
    labels = english["labels"] | {"specialties": "Xylophon", "shareable_goods": "Bunte Kisten"}
    rules = load_rules(write_rules(tmp_path, languages=[english | {"labels": labels}]))

    for cell in (rows("Leather", "Xylophon"), rows("Bunte Kisten"), rows("Bunte", "Kisten"), rows("Kisten")):
        assert priced_good_from_lines(cell, rules=rules) is None
    unreadable = priced_good_from_lines(rows("Leather", "Specialties"), rules=rules)
    assert unreadable is not None and unreadable.warnings, "the English label isn't one of these rules"


def _broken(label: str) -> list[tuple[str, ...]]:
    """``label`` on one, two and three lines, wherever it is broken, and with one word per line."""
    breaks = [(), *combinations(range(1, len(label)), 1), *combinations(range(1, len(label)), 2)]
    lines = [[label[start:end].strip() for start, end in pairwise((0, *places, len(label)))] for places in breaks]
    return [tuple(line for line in broken if line) for broken in (*lines, label.split())]


@pytest.mark.parametrize("language", LANGUAGES)
@pytest.mark.parametrize("label", ["specialties", "shareable_goods"])
def test_cells_without_a_price_are_skipped_however_their_label_is_broken(language: dict[str, Any], label: str) -> None:
    rules = default_rules().in_language(language["code"])
    leather = shown_names(language, "items")["Leather"]
    above = (leather,) if label == "specialties" else ()

    for lines in _broken(language["labels"][label]):
        for texts in (lines, [without_accents(line) for line in lines]):
            assert priced_good_from_lines(rows(*above, *texts), rules=rules) is None, texts


def test_spanish_specialties_that_the_game_breaks_within_the_word_are_skipped() -> None:
    spanish = default_rules().in_language("es")

    assert priced_good_from_lines(rows("Porcelana", "Especialidad", "es"), rules=spanish) is None


@pytest.mark.parametrize(
    "lines",
    [
        ("Towary, które", "można", "udostępnić"),
        ("Towary,", "które można", "udostępnić"),
        ("Towary, ktore", "mozna", "udostepnic"),
    ],
)
def test_the_long_polish_label_of_shareable_goods_is_skipped_on_several_lines(lines: tuple[str, ...]) -> None:
    assert priced_good_from_lines(rows(*lines), rules=default_rules().in_language("pl")) is None


@pytest.mark.parametrize("language", LANGUAGES)
def test_no_good_is_taken_for_a_cell_without_a_price(language: dict[str, Any]) -> None:
    rules = default_rules().in_language(language["code"])

    for name, shown in shown_names(language, "items").items():
        good = priced_good_from_lines(rows(shown, "190(95%)"), rules=rules)
        assert good is not None and good.item_matched == name
        for visible in range(3, len(shown)):
            assert priced_good_from_lines(rows(f"{shown[:visible]}…", "190(95%)"), rules=rules) is not None, shown


def test_last_letter_of_a_name_misread_as_a_digit_is_not_the_price() -> None:
    good = priced_good_from_lines(rows("Akik Ta1", "1038(104%)"), rules=default_rules().in_language("tr"))

    assert good is not None
    assert (good.item_raw, good.item_matched, good.price, good.price_pct) == ("Akik Ta1", "Agate", 1038, 104)


def test_price_read_on_the_line_of_the_name_is_kept() -> None:
    good = priced_good_from_lines(rows("Firearms 1187"))

    assert good is not None
    assert good.price == 1187


def test_goods_price_in_thousands() -> None:
    good = priced_good_from_lines(rows("Firearms", "1.187K(108%)"))

    assert good is not None
    assert (good.item_matched, good.price, good.price_pct) == ("Firearms", 1187, 108)
