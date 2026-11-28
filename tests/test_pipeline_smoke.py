"""Seam A: every test image goes through a Pipeline built once per installed engine."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any, cast, get_args

import cv2
import numpy as np
import pytest

from conftest import GROUND_TRUTH, IMGS, requires_rapidocr

from uncharted_waters_ocr.debug import DebugSink
from uncharted_waters_ocr.models import Screen
from uncharted_waters_ocr.ocr import Box, Image, OcrEngine, TextLine, build_engine
from uncharted_waters_ocr.pipeline import Pipeline

TEST_IMAGES = sorted(p for p in IMGS.iterdir() if p.suffix.lower() in {".png", ".jpg", ".jpeg"})

ENGINES = [
    pytest.param("rapidocr", marks=requires_rapidocr),
]


def ground_truth(image: Path) -> dict[str, Any]:
    data: dict[str, Any] = json.loads((GROUND_TRUTH / f"{image.stem}.json").read_text(encoding="utf-8"))
    return data


# imencode/imdecode rather than imwrite/imread: those fail on non-ASCII paths on Windows.
def write_image(path: Path, image: Image) -> None:
    ok, encoded = cv2.imencode(path.suffix, image)
    assert ok
    encoded.tofile(path)


def read_image(path: Path) -> Image | None:
    return cast(Image | None, cv2.imdecode(np.fromfile(path, dtype=np.uint8), cv2.IMREAD_COLOR))


class MisreadingEngine:
    """An engine that reads the same wrong text everywhere."""

    name = "misreading"

    def read_block(self, image: Image) -> list[TextLine]:
        line = self.read_line(image)
        return [line] if line else []

    def read_line(self, image: Image, allowlist: str | None = None) -> TextLine | None:
        height, width = image.shape[:2]
        return TextLine("Qwerty", Box(0, 0, width, height), 0.5)


@pytest.fixture(scope="module", params=ENGINES)
def engine(request: pytest.FixtureRequest) -> Iterator[OcrEngine]:
    yield build_engine(request.param)


@pytest.fixture(scope="module")
def pipeline(engine: OcrEngine) -> Pipeline:
    return Pipeline(engine)


def test_there_are_test_images() -> None:
    assert TEST_IMAGES, f"no test images in {IMGS}"


@pytest.mark.parametrize("image", TEST_IMAGES, ids=lambda p: p.name)
def test_every_test_image_has_a_labelled_screen(image: Path) -> None:
    assert ground_truth(image)["screen"] in get_args(Screen)


@pytest.mark.parametrize("image", TEST_IMAGES, ids=lambda p: p.name)
def test_pipeline_processes_image_without_errors(pipeline: Pipeline, image: Path) -> None:
    result = pipeline.process(image)

    assert result.errors == []
    assert result.file == str(image)
    assert result.timings.total > 0


@pytest.mark.parametrize("image", TEST_IMAGES, ids=lambda p: p.name)
def test_screen_matches_ground_truth(pipeline: Pipeline, image: Path) -> None:
    result = pipeline.process(image)

    assert result.screen == ground_truth(image)["screen"], result.warnings
    assert result.timings.classify > 0


def test_image_showing_neither_screen_is_unknown_with_a_warning(pipeline: Pipeline, tmp_path: Path) -> None:
    image = tmp_path / "noise.png"
    rng = np.random.default_rng(0)
    write_image(image, rng.integers(0, 256, size=(1600, 740, 3), dtype=np.uint8))

    result = pipeline.process(image)

    assert result.errors == []
    assert result.screen == "unknown"
    assert result.warnings, "an unknown screen must explain what wasn't found"


def test_debug_dir_receives_an_annotated_copy(engine: OcrEngine, tmp_path: Path) -> None:
    image = IMGS / "snapshot_101.jpg"
    pipeline = Pipeline(engine, DebugSink(tmp_path))

    pipeline.process(image)

    written = read_image(tmp_path / f"{image.name}.png")
    original = read_image(image)
    assert written is not None and original is not None
    assert written.shape == original.shape
    assert not np.array_equal(written, original), "debug image should carry annotations"


@pytest.mark.parametrize("image", ["Screenshot_20250403-212831.png", "snapshot_101.jpg"])
def test_candidates_whose_labels_ocr_rejects_give_unknown_with_what_was_read(image: str) -> None:
    result = Pipeline(MisreadingEngine()).process(IMGS / image)

    assert result.errors == []
    assert result.screen == "unknown"
    assert any("Qwerty" in warning for warning in result.warnings), result.warnings
