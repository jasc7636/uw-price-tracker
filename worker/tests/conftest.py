import importlib.util
from pathlib import Path

import pytest

from uncharted_waters_ocr.ocr import ENGINE_NAMES, TESSERACT_ENGINES, missing_model_files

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

ENGINE_PARAMS = [pytest.param(name, marks=requires_engine(name), id=name) for name in ENGINE_NAMES]
"""Every engine, each skipped with a reason when it isn't installed."""
