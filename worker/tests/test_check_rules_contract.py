"""The contract check fails when the API contract's City, Item or Language enum differs from the rules file."""

import contextlib
import importlib.util
import io
import json
from collections.abc import Sequence
from pathlib import Path
from types import ModuleType

import pytest

from conftest import REPO_ROOT

SCRIPT = Path(__file__).parents[1] / "scripts" / "check_rules_contract.py"


def load_script() -> ModuleType:
    spec = importlib.util.spec_from_file_location("check_rules_contract", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


check = load_script()

CITIES = ["Stockholm", "St. George’s", "Athens"]
ITEMS = ["Agate", "Porcelain", "Tea Leaves"]
LANGUAGES = ("en", "de")


def write_files(
    tmp_path: Path, cities: list[str], items: list[str], languages: Sequence[str] = LANGUAGES
) -> tuple[Path, Path]:
    """A contract with these enums, and rules with ``CITIES``, ``ITEMS`` and ``LANGUAGES``."""
    contract = tmp_path / "openapi.yaml"
    lines = ["openapi: 3.1.0", "components:", "  schemas:", "    City:", "      type: string", "      enum:"]
    lines += [f"        - {city}" for city in cities]
    lines += ["    Item:", "      type: string", "      enum:"]
    lines += [f"        - {item}" for item in items]
    lines += ["    Language:", "      type: string", "      enum:"]
    lines += [f"        - {code}" for code in languages]
    contract.write_text("\n".join(lines) + "\n", encoding="utf-8")
    rules = tmp_path / "rules.json"
    rules_items = [{"name": item, "weight": None, "base_price": None} for item in ITEMS]
    content = {"cities": CITIES, "items": rules_items, "languages": [{"code": code} for code in LANGUAGES]}
    rules.write_text(json.dumps(content, ensure_ascii=False), encoding="utf-8")
    return contract, rules


def run(contract: Path, rules: Path) -> tuple[int, str]:
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        code = check.main(["--contract", str(contract), "--rules", str(rules)])
    return code, out.getvalue()


def test_matching_enums_pass(tmp_path: Path) -> None:
    code, output = run(*write_files(tmp_path, CITIES, ITEMS))

    assert code == 0, output


def test_city_missing_from_the_contract_fails(tmp_path: Path) -> None:
    code, output = run(*write_files(tmp_path, ["Stockholm", "Athens"], ITEMS))

    assert code == 1
    assert "City: missing from the contract: 'St. George’s'" in output


def test_item_only_in_the_contract_fails(tmp_path: Path) -> None:
    code, output = run(*write_files(tmp_path, CITIES, [*ITEMS, "Silk"]))

    assert code == 1
    assert "Item: not in the rules file: 'Silk'" in output


def test_language_missing_from_the_contract_fails(tmp_path: Path) -> None:
    code, output = run(*write_files(tmp_path, CITIES, ITEMS, ["en"]))

    assert code == 1
    assert "Language: missing from the contract: 'de'" in output


def test_same_names_in_another_order_fail(tmp_path: Path) -> None:
    code, output = run(*write_files(tmp_path, CITIES, list(reversed(ITEMS))))

    assert code == 1
    assert "Item: same names, different order" in output


def test_contract_without_the_enum_fails(tmp_path: Path) -> None:
    contract, rules = write_files(tmp_path, CITIES, ITEMS)
    contract.write_text("openapi: 3.1.0\ncomponents:\n  schemas: {}\n", encoding="utf-8")

    code, output = run(contract, rules)

    assert code == 1
    assert "no enum at components.schemas.City" in output


def test_the_repository_contract_matches_the_rules_file() -> None:
    contract, rules = REPO_ROOT / "api" / "openapi.yaml", REPO_ROOT / "rules" / "rules.json"
    if not (contract.is_file() and rules.is_file()):
        pytest.skip(f"no API contract or rules file under {REPO_ROOT} (outside the repository)")

    code, output = run(contract, rules)

    assert code == 0, output
