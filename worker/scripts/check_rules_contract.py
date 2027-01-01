"""Check that the API contract's City, Item and Language enums equal the rules file's cities, goods and languages.

Run from the worker folder (CI runs it on every change):

    python scripts/check_rules_contract.py [--contract ../api/openapi.yaml] [--rules ../rules/rules.json]

Exits 0 when all three lists match, names and order, and 1 with what differs otherwise.
"""

import argparse
import json
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--contract", type=Path, default=REPO_ROOT / "api" / "openapi.yaml")
    parser.add_argument("--rules", type=Path, default=REPO_ROOT / "rules" / "rules.json")
    args = parser.parse_args(argv)

    contract = yaml.safe_load(args.contract.read_text(encoding="utf-8"))
    rules = json.loads(args.rules.read_text(encoding="utf-8"))
    problems = [
        *_compare("City", _enum(contract, "City"), rules["cities"]),
        *_compare("Item", _enum(contract, "Item"), [item["name"] for item in rules["items"]]),
        *_compare("Language", _enum(contract, "Language"), [language["code"] for language in rules["languages"]]),
    ]
    if problems:
        print(f"{args.contract} differs from {args.rules}:", file=sys.stderr)
        for problem in problems:
            print(f"- {problem}", file=sys.stderr)
        return 1
    print(f"{args.contract}: City, Item and Language enums match {args.rules}")
    return 0


def _enum(contract: Any, schema: str) -> list[str] | None:
    try:
        values = contract["components"]["schemas"][schema]["enum"]
    except (KeyError, TypeError):
        return None
    return [str(value) for value in values]


def _compare(schema: str, contract_names: list[str] | None, rules_names: list[str]) -> list[str]:
    if contract_names is None:
        return [f"{schema}: no enum at components.schemas.{schema}"]
    if contract_names == rules_names:
        return []
    problems = []
    if missing := [name for name in rules_names if name not in contract_names]:
        problems.append(f"{schema}: missing from the contract: {', '.join(map(repr, missing))}")
    if extra := [name for name in contract_names if name not in rules_names]:
        problems.append(f"{schema}: not in the rules file: {', '.join(map(repr, extra))}")
    if not problems:
        problems.append(f"{schema}: same names, different order (or repeats)")
    return problems


if __name__ == "__main__":
    sys.exit(main())
