import importlib.util
from pathlib import Path

import pytest

IMGS = Path(__file__).parent / "imgs"
GROUND_TRUTH = Path(__file__).parent / "ground_truth"

requires_rapidocr = pytest.mark.skipif(
    any(importlib.util.find_spec(m) is None for m in ("rapidocr", "onnxruntime")),
    reason="RapidOCR is not installed (pip install -e .[rapidocr])",
)
