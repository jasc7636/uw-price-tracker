import importlib.util
import json
import socket
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from functools import cache
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator

from uncharted_waters_ocr.ocr import ENGINE_NAMES, TESSERACT_ENGINES, missing_model_files
from uncharted_waters_ocr.result_document import RESULT_DOCUMENT_SCHEMA
from uncharted_waters_ocr.rules import BUNDLED_RULES

IMGS = Path(__file__).parent / "imgs"
GROUND_TRUTH = Path(__file__).parent / "ground_truth"


def _package_skip_reason(name: str) -> str | None:
    modules: tuple[str, ...]
    if name in TESSERACT_ENGINES:
        modules, extra = ("tesserocr",), "tesseract"
    else:
        modules, extra = ("rapidocr", "onnxruntime"), "rapidocr"
    if any(importlib.util.find_spec(m) is None for m in modules):
        return f"engine {name}: package not installed (pip install -e .[{extra}])"
    return None


def _engine_skip_reason(name: str) -> str | None:
    if reason := _package_skip_reason(name):
        return reason
    if missing := missing_model_files(name):
        return f"engine {name}: model files missing ({', '.join(map(str, missing))}); run python scripts/download_models.py"
    return None


def requires_engine_package(name: str) -> pytest.MarkDecorator:
    """Skip unless the engine's Python package is installed; its model files may be missing."""
    reason = _package_skip_reason(name)
    return pytest.mark.skipif(reason is not None, reason=reason or "")


def requires_engine(name: str) -> pytest.MarkDecorator:
    """Skip unless the engine's package and model files are installed."""
    reason = _engine_skip_reason(name)
    return pytest.mark.skipif(reason is not None, reason=reason or "")


requires_rapidocr = requires_engine("rapidocr")

RECORDING_FRAME_PREFIX = "recording_"
"""Test images that are frames of screen recordings, two of them only 486 px wide."""


NEEDS_BOTH_ENGINES = "spanish_products_info_alexandria.png"
"""Tesseract reads nothing in its title, and RapidOCR misreads a city. Together, as in the worker, they read it all."""


@pytest.fixture(autouse=True)
def _skip_frames_that_one_engine_cannot_read(request: pytest.FixtureRequest) -> None:
    """Per-engine tests skip the recording frames for Tesseract without the fallback.

    At 486 px Tesseract alone misreads the market's button labels and misses faint names;
    the worker reads these frames with the RapidOCR fallback, which test_observation checks.
    One frame is skipped for every engine alone (``NEEDS_BOTH_ENGINES``).
    """
    callspec = getattr(request.node, "callspec", None)
    if callspec is None:
        return
    engine = callspec.params.get("engine", callspec.params.get("engine_name"))
    image = callspec.params.get("image")
    if engine in TESSERACT_ENGINES and image is not None and Path(str(image)).name.startswith(RECORDING_FRAME_PREFIX):
        pytest.skip(f"{engine} alone, without the worker's RapidOCR fallback, on a recording frame")
    if engine is not None and image is not None and Path(str(image)).name == NEEDS_BOTH_ENGINES:
        pytest.skip(f"{engine} alone, on a frame that needs both engines")


ENGINE_PARAMS = [pytest.param(name, marks=requires_engine(name), id=name) for name in ENGINE_NAMES]
"""Every engine, each skipped with a reason when it isn't installed."""


REPO_ROOT = Path(__file__).resolve().parents[2]
"""The repository root, when the tests run from a checkout (not in the Docker image)."""


def log_entries(output: str) -> list[dict[str, Any]]:
    """The lines of the worker's log, each checked to be a JSON object with the shared fields."""
    entries: list[dict[str, Any]] = [json.loads(line) for line in output.splitlines()]
    for entry in entries:
        assert datetime.fromisoformat(entry["time"]).tzinfo, entry
        assert entry["level"] in ("INFO", "WARN", "ERROR") and entry["msg"], entry
    return entries


@contextmanager
def closed_port() -> Iterator[str]:
    """The address of a port on this machine that refuses connections."""
    with socket.socket() as reserved:  # bound but not listening
        reserved.bind(("127.0.0.1", 0))
        yield f"http://127.0.0.1:{reserved.getsockname()[1]}"


def bundled_rules_data() -> dict[str, Any]:
    """A fresh copy of the bundled rules file's contents."""
    data: dict[str, Any] = json.loads(BUNDLED_RULES.read_text(encoding="utf-8"))
    return data


LANGUAGES = [pytest.param(entry, id=entry["name"]) for entry in bundled_rules_data()["languages"]]
"""The entry of every language in the bundled rules file."""


def shown_names(language: dict[str, Any], kind: str) -> dict[str, str]:
    """What the game shows for each of the ``cities`` or ``items`` in a language, by the English name."""
    if kind in language:
        names: dict[str, str] = language[kind]
        return names
    english = [entry if kind == "cities" else entry["name"] for entry in bundled_rules_data()[kind]]
    return {name: name for name in english}


def without_accents(shown: str) -> str:
    """``shown`` as OCR reads it when it misses every accent. The letters are all that the game's languages have."""
    return shown.translate(str.maketrans("ÁÇÉÜàáãäçèéëíïñóõúüćęğİıłńśŞşż", "ACEUaaaaceeeiinoouucegIilnsSsz"))


def write_rules(directory: Path, **changes: object) -> Path:
    """Write the bundled rules with top-level ``changes`` to ``directory/rules.json``.

    With other ``cities`` or ``items``, the only language is English, unless ``languages`` are given:
    the others have names for the bundled ones.
    """
    directory.mkdir(parents=True, exist_ok=True)
    if not changes.keys().isdisjoint({"cities", "items"}):
        changes = {"languages": bundled_rules_data()["languages"][:1]} | changes
    path = directory / "rules.json"
    path.write_text(json.dumps(bundled_rules_data() | changes, ensure_ascii=False), encoding="utf-8")
    return path


@cache
def _result_document_validator() -> Draft202012Validator:
    schema = json.loads(RESULT_DOCUMENT_SCHEMA.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def assert_valid_result_document(data: Any) -> None:
    """Fail with every problem found unless ``data`` matches the result-document schema."""
    problems = [f"{error.json_path}: {error.message}" for error in _result_document_validator().iter_errors(data)]
    assert not problems, "\n".join(problems)
