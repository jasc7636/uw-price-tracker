"""Seam B: the game data comes from the shared rules file, checked against its JSON Schema."""

from pathlib import Path
from typing import Any, cast

import pytest

from conftest import REPO_ROOT, bundled_rules_data, write_rules

from uncharted_waters_ocr.rules import (
    BUNDLED_RULES,
    BUNDLED_SCHEMA,
    ItemInfo,
    Labels,
    Language,
    Range,
    RulesError,
    load_rules,
)

SPEC_ITEMS = {
    "Agate": (100, 1000), "Alcohol": (65, 850), "Bananas": (4, 50), "Carpets": (30, 400),
    "Cloth": (22, 250), "Diamonds": (80, 1200), "Dye": (20, 300), "Firearms": (100, 1100),
    "Fish": (5, 70), "Gold": (75, 900), "Leather": (16, 200), "Meat": (6, 90),
    "Medicine": (11, 150), "Paper": (13, 130), "Peanuts": (10, 110), "Pearls": (68, 750),
    "Porcelain": (57, 800), "Tea Leaves": (37, 450), "Tin": (25, 350), "Tobacco": (50, 500),
}  # fmt: skip
"""The spec's initial item table, (weight, base price) per good, with Porcelain read off the
screenshots later: weight 57 on a card, and every price seen rounds to its percentage of 800."""


@pytest.fixture(autouse=True)
def no_rules_file_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("RULES_FILE", raising=False)


def test_bundled_rules_hold_the_40_cities() -> None:
    rules = load_rules()

    assert len(rules.cities) == len(set(rules.cities)) == 40
    assert rules.cities[0] == "Stockholm" and rules.cities[-1] == "Athens"
    assert {"Nassau", "St. George’s", "Santo Domingo", "Rio de Janeiro"} <= set(rules.cities)


def test_bundled_rules_hold_the_spec_item_table() -> None:
    rules = load_rules()

    assert {name: (info.weight, info.base_price) for name, info in rules.items.items()} == SPEC_ITEMS


def test_bundled_rules_hold_the_limits() -> None:
    rules = load_rules()

    assert rules.price_pct == Range(84, 110)
    assert rules.price_check == "rounded_pct"
    assert rules.stock == Range(1, 99999)
    assert rules.name_match_threshold == 80


def test_bundled_rules_hold_english_with_its_labels() -> None:
    english, *_ = load_rules().languages

    assert (english.code, english.name) == ("en", "English")
    assert english.labels == Labels(
        products_info="Products Info",
        purchase="Purchase",
        sell="Sell",
        price="Price",
        weight="Weight",
        specialties="Specialties",
        shareable_goods="Shareable goods",
        profit="Profit",
    )


def names_shown(language: Language) -> dict[str, str]:
    """The language's names of cities and goods by their canonical names, as they are compared: see ``normalise``."""
    return {**language.cities, **language.items}


def test_bundled_rules_hold_german_with_its_names() -> None:
    (german,) = [language for language in load_rules().languages if language.code == "de"]

    assert german.name == "German"
    assert (german.labels.products_info, german.labels.purchase, german.labels.sell) == ("Produktinfo", "Kaufen", "Verkaufen")
    names = names_shown(german)
    assert (names["Panama City"], names["Athens"]) == ("panama-stadt", "athen")
    assert (names["Agate"], names["Peanuts"], names["Tea Leaves"]) == ("achat", "erdnusse", "tee")


def test_every_language_has_every_city_and_good() -> None:
    rules = load_rules()

    for language in rules.languages:
        assert set(language.cities) == set(rules.cities) and set(language.items) == set(rules.items), language.name


def test_the_english_names_are_the_canonical_ones() -> None:
    english, *_ = load_rules().languages

    assert names_shown(english)["Rio de Janeiro"] == "rio de janeiro"
    assert names_shown(english)["Agate"] == "agate"


def test_rules_are_english_until_another_language_is_chosen() -> None:
    rules = load_rules()

    assert rules.language.code == "en"
    assert rules.in_language("de").language.name == "German"


def _german() -> dict[str, Any]:
    (german,) = [language for language in bundled_rules_data()["languages"] if language["code"] == "de"]
    return cast(dict[str, Any], german)


@pytest.mark.parametrize(
    ("kind", "changes", "expected"),
    [
        ("cities", {"Hamburg": None}, r"$.languages[1].cities: German has no name for 'Hamburg'"),
        ("items", {"Agate": None}, r"$.languages[1].items: German has no name for 'Agate'"),
        ("cities", {"Atlantis": "Atlantis"}, r"$.languages[1].cities: German has a name for 'Atlantis', which isn't in $.cities"),
        ("items", {"Rum": "Rum"}, r"$.languages[1].items: German has a name for 'Rum', which isn't in $.items"),
        ("items", {"Gold": "Perlen"}, r"$.languages[1].items: 'Gold' and 'Pearls' have the same name in German: 'Perlen'"),
        ("items", {"Gold": "pérlen"}, r"$.languages[1].items: 'Gold' and 'Pearls' have the same name in German: 'pérlen' and 'Perlen'"),
        ("cities", {"Edo": "Łondon"}, r"$.languages[1].cities: 'London' and 'Edo' have the same name in German: 'London' and 'Łondon'"),
    ],
    ids=["city-missing", "good-missing", "unknown-city", "unknown-good", "same-name", "same-but-for-accents", "l-with-stroke"],
)  # fmt: skip
def test_wrong_names_of_a_language_are_refused(
    tmp_path: Path, kind: str, changes: dict[str, str | None], expected: str
) -> None:
    english, *_ = bundled_rules_data()["languages"]
    german = _german()
    german[kind] = {name: shown for name, shown in (german[kind] | changes).items() if shown is not None}

    with pytest.raises(RulesError) as raised:
        load_rules(write_rules(tmp_path, languages=[english, german]))

    assert [line for line in str(raised.value).splitlines()[1:]] == [f"- {expected}"]


def test_english_cities_that_differ_only_in_accents_are_refused(tmp_path: Path) -> None:
    with pytest.raises(RulesError, match=r"\$\.cities: 'Edo' and 'Édo' have the same name in English"):
        load_rules(write_rules(tmp_path, cities=["Edo", "Édo"]))


def test_a_language_listed_twice_is_refused(tmp_path: Path) -> None:
    english, *_ = bundled_rules_data()["languages"]

    with pytest.raises(RulesError, match=r"\$\.languages: the code 'de' is listed twice"):
        load_rules(write_rules(tmp_path, languages=[english, _german(), _german() | {"name": "Austrian"}]))


@pytest.mark.parametrize("kind", ["cities", "items"])
def test_only_english_has_no_names_of_its_own(tmp_path: Path, kind: str) -> None:
    english, *_ = bundled_rules_data()["languages"]
    german = _german()
    names = german.pop(kind)

    with pytest.raises(RulesError, match=rf"\$\.languages\[1\]: '{kind}' is a required property"):
        load_rules(write_rules(tmp_path / "german", languages=[english, german]))
    with pytest.raises(RulesError, match=rf"\$\.languages\[0\]\.{kind}"):
        load_rules(write_rules(tmp_path / "english", languages=[english | {kind: names}]))


def test_language_without_a_label_for_the_profit_is_loaded(tmp_path: Path) -> None:
    english, *_ = bundled_rules_data()["languages"]
    del english["labels"]["profit"]

    (language,) = load_rules(write_rules(tmp_path, languages=[english])).languages

    assert language.labels.profit is None


def test_language_without_another_label_is_refused(tmp_path: Path) -> None:
    english, *_ = bundled_rules_data()["languages"]
    del english["labels"]["sell"]

    with pytest.raises(RulesError, match=r"\$\.languages\[0\]\.labels: 'sell' is a required property"):
        load_rules(write_rules(tmp_path, languages=[english]))


def test_bundled_copy_equals_the_shared_rules_file() -> None:
    shared = REPO_ROOT / "rules"
    if not shared.is_dir():
        pytest.skip(f"no shared rules folder at {shared} (outside the repository)")

    assert BUNDLED_RULES.read_text(encoding="utf-8") == (shared / "rules.json").read_text(encoding="utf-8")
    assert BUNDLED_SCHEMA.read_text(encoding="utf-8") == (shared / "rules.schema.json").read_text(encoding="utf-8")


def test_rules_file_env_selects_the_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RULES_FILE", str(write_rules(tmp_path, name_match_threshold=90)))

    assert load_rules().name_match_threshold == 90


def test_explicit_path_wins_over_the_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RULES_FILE", str(write_rules(tmp_path / "env", name_match_threshold=90)))

    assert load_rules(write_rules(tmp_path / "arg", name_match_threshold=70)).name_match_threshold == 70


def test_empty_env_uses_the_bundled_copy(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RULES_FILE", "")

    assert load_rules() == load_rules(BUNDLED_RULES)


def test_any_rules_file_matching_the_schema_is_loaded(tmp_path: Path) -> None:
    items = [{"name": "Rum", "weight": 9, "base_price": 120}, {"name": "Silk", "weight": None, "base_price": 600}]

    rules = load_rules(write_rules(tmp_path, cities=["Tortuga"], items=items, price_pct={"min": 50, "max": 150}))

    assert rules.cities == ("Tortuga",)
    assert dict(rules.items) == {"Rum": ItemInfo(9, 120), "Silk": ItemInfo(None, 600)}
    assert rules.price_pct == Range(50, 150)


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({"name_match_threshold": "80"}, "$.name_match_threshold: '80' is not of type 'number'"),
        ({"price_check": "tolerance"}, "$.price_check: 'tolerance' is not one of ['rounded_pct']"),
        ({"stock": {"min": 0}}, "$.stock: 'max' is a required property"),
        ({"cities": ["Edo", "Edo"]}, "$.cities: ['Edo', 'Edo'] has non-unique elements"),
        ({"languages": []}, "$.languages: [] should be non-empty"),
        ({"extra": 1}, "Additional properties are not allowed ('extra' was unexpected)"),
    ],
)
def test_file_that_violates_the_schema_is_refused(tmp_path: Path, changes: dict[str, object], expected: str) -> None:
    path = write_rules(tmp_path, **changes)

    with pytest.raises(RulesError) as raised:
        load_rules(path)

    assert str(path) in str(raised.value)
    assert expected in str(raised.value)


def test_misspelt_item_field_is_refused_with_its_location(tmp_path: Path) -> None:
    items = bundled_rules_data()["items"]
    items[3] = {"name": "Carpets", "wieght": 30, "base_price": 400}

    with pytest.raises(RulesError, match=r"\$\.items\[3\]: 'weight' is a required property"):
        load_rules(write_rules(tmp_path, items=items))


def test_every_schema_violation_is_listed(tmp_path: Path) -> None:
    with pytest.raises(RulesError) as raised:
        load_rules(write_rules(tmp_path, name_match_threshold=101, price_check=None))

    assert "$.name_match_threshold" in str(raised.value)
    assert "$.price_check" in str(raised.value)


def test_duplicate_item_names_are_refused(tmp_path: Path) -> None:
    items = [{"name": "Gold", "weight": 75, "base_price": 900}, {"name": "Gold", "weight": 1, "base_price": 1}]

    with pytest.raises(RulesError, match="item 'Gold' is listed twice"):
        load_rules(write_rules(tmp_path, items=items))


def test_range_whose_min_exceeds_its_max_is_refused(tmp_path: Path) -> None:
    with pytest.raises(RulesError, match=r"price_pct: min 110 is above max 85"):
        load_rules(write_rules(tmp_path, price_pct={"min": 110, "max": 85}))


def test_file_that_is_not_json_is_refused(tmp_path: Path) -> None:
    path = tmp_path / "rules.json"
    path.write_text('{"cities": [', encoding="utf-8")

    with pytest.raises(RulesError, match="not valid JSON"):
        load_rules(path)


def test_missing_file_is_refused(tmp_path: Path) -> None:
    with pytest.raises(RulesError, match="cannot read"):
        load_rules(tmp_path / "missing.json")


def test_range_contains_its_ends() -> None:
    assert 85 in Range(85, 110) and 110 in Range(85, 110)
    assert 84 not in Range(85, 110) and 111 not in Range(85, 110)

