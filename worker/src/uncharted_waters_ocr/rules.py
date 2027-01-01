"""The game data that readings are checked against, from the shared rules file.

The file is the repository's ``rules/rules.json``, described by ``rules/rules.schema.json``;
the Go server reads the same file. The package bundles a copy of both (``data/``), so the
CLI and the tests work without configuration. ``RULES_FILE`` selects another rules file;
the schema always comes from the package.
"""

import json
import os
from collections.abc import Mapping
from dataclasses import dataclass, replace
from functools import cache
from importlib.resources import files
from importlib.resources.abc import Traversable
from pathlib import Path
from types import MappingProxyType
from typing import Any, Literal

from jsonschema import Draft202012Validator

from uncharted_waters_ocr.text import normalise

RULES_FILE_ENV = "RULES_FILE"
"""Environment variable with the path of the rules file to use instead of the bundled copy."""

BUNDLED_RULES: Traversable = files("uncharted_waters_ocr") / "data" / "rules.json"
"""The package's copy of the shared rules file."""
BUNDLED_SCHEMA: Traversable = files("uncharted_waters_ocr") / "data" / "rules.schema.json"
"""The package's copy of the rules file's JSON Schema."""

PriceCheck = Literal["rounded_pct"]

ENGLISH = "en"
"""The code of the language whose names are the canonical ones. It has none of its own in the file."""

_PLAIN_CITY_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz .'’"


class RulesError(Exception):
    """The rules file can't be read, isn't JSON, or doesn't match its schema."""


@dataclass(frozen=True, slots=True)
class ItemInfo:
    """What is known about a good. None while unknown, which skips the checks that need it."""

    weight: int | None = None
    base_price: int | None = None


@dataclass(frozen=True, slots=True)
class Range:
    """An inclusive range of integers."""

    min: int
    max: int

    def __contains__(self, value: object) -> bool:
        return isinstance(value, int) and self.min <= value <= self.max

    def __str__(self) -> str:
        return f"{self.min}-{self.max}"


@dataclass(frozen=True, slots=True)
class Labels:
    """The fixed texts of the game in one language, spelled as the game shows them."""

    products_info: str
    purchase: str
    sell: str
    price: str
    weight: str
    specialties: str
    shareable_goods: str
    profit: str | None = None
    """None while unknown: the line is then recognised by its form."""


@dataclass(frozen=True, slots=True)
class Language:
    """A language of the game."""

    code: str
    name: str
    """In English."""
    labels: Labels
    cities: Mapping[str, str]
    """The name of each city in this language, by its canonical name. It isn't spelled as the game
    shows it, but as it is compared with what was read: see ``normalise``."""
    items: Mapping[str, str]
    """The name of each good, likewise."""


@dataclass(frozen=True, slots=True)
class Rules:
    """The contents of a rules file (see the schema for what each field means)."""

    cities: tuple[str, ...]
    items: Mapping[str, ItemInfo]
    price_pct: Range
    price_check: PriceCheck
    stock: Range
    name_match_threshold: float
    languages: tuple[Language, ...]
    language: Language
    """The one whose names and labels texts are compared with: the first, until ``in_language`` chooses another."""
    city_characters: str
    """Every character that a city's name can have in any of the languages."""

    def in_language(self, code: str) -> "Rules":
        """The same rules, with the texts of the language ``code``."""
        return replace(self, language=next(language for language in self.languages if language.code == code))


def load_rules(path: Path | Traversable | None = None) -> Rules:
    """Load and check the rules file at ``path``; by default ``RULES_FILE``, else the bundled copy.

    Raises ``RulesError`` naming the file and every problem found.
    """
    if path is None and (env := os.environ.get(RULES_FILE_ENV)):
        path = Path(env)
    source: Path | Traversable = BUNDLED_RULES if path is None else path
    try:
        text = source.read_text(encoding="utf-8")
    except OSError as exc:
        raise RulesError(f"rules file {source}: cannot read it ({exc})") from exc
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise RulesError(f"rules file {source}: not valid JSON ({exc})") from exc
    if problems := _schema_problems(data) or _content_problems(data):
        raise RulesError(f"rules file {source} doesn't match {BUNDLED_SCHEMA.name}:\n" + "\n".join(problems))
    languages = tuple(_language(entry, data) for entry in data["languages"])
    return Rules(
        cities=tuple(data["cities"]),
        items=MappingProxyType({i["name"]: ItemInfo(i["weight"], i["base_price"]) for i in data["items"]}),
        price_pct=Range(**data["price_pct"]),
        price_check=data["price_check"],
        stock=Range(**data["stock"]),
        name_match_threshold=float(data["name_match_threshold"]),
        languages=languages,
        language=languages[0],
        city_characters=_city_characters(data),
    )


@cache
def default_rules() -> Rules:
    """The rules from ``RULES_FILE`` or the bundled copy, loaded once per process."""
    return load_rules()


@cache
def _validator() -> Draft202012Validator:
    schema = json.loads(BUNDLED_SCHEMA.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def _schema_problems(data: Any) -> list[str]:
    errors = sorted(_validator().iter_errors(data), key=lambda error: list(map(str, error.absolute_path)))
    return [f"- {error.json_path}: {error.message}" for error in errors]


def _language(entry: Any, data: Any) -> Language:
    def compared(kind: str) -> Mapping[str, str]:
        return MappingProxyType({name: normalise(shown) for name, shown in _names(entry, data, kind).items()})

    return Language(entry["code"], entry["name"], Labels(**entry["labels"]), compared("cities"), compared("items"))


def _names(entry: Any, data: Any, kind: str) -> dict[str, str]:
    """What the game shows for each city or good (``kind``) in the language ``entry``, by its canonical name."""
    if entry["code"] == ENGLISH:
        return {name: name for name in _canonical(data, kind)}
    names: dict[str, str] = entry[kind]
    return names


def _canonical(data: Any, kind: str) -> list[str]:
    return [entry if kind == "cities" else entry["name"] for entry in data[kind]]


def _city_characters(data: Any) -> str:
    shown = {ch for entry in data["languages"] for name in _names(entry, data, "cities").values() for ch in name}
    return _PLAIN_CITY_CHARACTERS + "".join(sorted(shown - set(_PLAIN_CITY_CHARACTERS)))


def _content_problems(data: Any) -> list[str]:
    """What the schema can't express: unique item names, ranges in order, and complete languages."""
    problems = []
    seen: set[str] = set()
    for item in data["items"]:
        if item["name"] in seen:
            problems.append(f"- $.items: item {item['name']!r} is listed twice")
        seen.add(item["name"])
    for key in ("price_pct", "stock"):
        if data[key]["min"] > data[key]["max"]:
            problems.append(f"- $.{key}: min {data[key]['min']} is above max {data[key]['max']}")
    codes = [entry["code"] for entry in data["languages"]]
    repeated = sorted({code for code in codes if codes.count(code) > 1})
    problems += [f"- $.languages: the code {code!r} is listed twice" for code in repeated]
    for index, entry in enumerate(data["languages"]):
        for kind in ("cities", "items"):
            own = f"$.languages[{index}].{kind}"
            if entry["code"] == ENGLISH and kind in entry:
                problems.append(f"- {own}: {entry['name']} has no names of its own, they are in $.{kind}")
            place = f"$.{kind}" if entry["code"] == ENGLISH else own
            problems += [f"- {place}: {problem}" for problem in _name_problems(entry, data, kind)]
    return problems


def _name_problems(entry: Any, data: Any, kind: str) -> list[str]:
    """Names that the language ``entry`` lacks, that belong to nothing, or that two cities or goods share."""
    names, canonical, language = _names(entry, data, kind), _canonical(data, kind), entry["name"]
    problems = [f"{language} has no name for {name!r}" for name in canonical if name not in names]
    problems += [
        f"{language} has a name for {name!r}, which isn't in $.{kind}" for name in names if name not in canonical
    ]
    first: dict[str, str] = {}
    for name, shown in names.items():
        other = first.setdefault(normalise(shown), name)
        if other != name:
            spellings = " and ".join(repr(spelling) for spelling in dict.fromkeys((names[other], shown)))
            problems.append(f"{other!r} and {name!r} have the same name in {language}: {spellings}")
    return problems
