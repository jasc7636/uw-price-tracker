"""Seam B: fuzzy matching of OCR text against the known names, no engine needed."""

import pytest

from uncharted_waters_ocr.validation import CITIES, NameMatch, match_city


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
