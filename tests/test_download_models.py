"""The download script fetches exactly the model files the engines load."""

import importlib.util
from pathlib import Path
from types import ModuleType

from uncharted_waters_ocr.ocr import ENGINE_NAMES, MODEL_FILES_DIR, required_model_files

SCRIPT = Path(__file__).parents[1] / "scripts" / "download_models.py"


def load_script() -> ModuleType:
    spec = importlib.util.spec_from_file_location("download_models", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_download_script_fetches_every_file_the_engines_load() -> None:
    script = load_script()

    downloaded = {MODEL_FILES_DIR / model.path for model in script.MODEL_FILES}
    needed = {path for name in ENGINE_NAMES for path in required_model_files(name)}

    assert downloaded == needed

