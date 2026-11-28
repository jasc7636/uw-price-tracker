"""Seam A: every test image goes through a Pipeline built once per installed engine."""

from collections.abc import Iterator
from pathlib import Path

import pytest

from conftest import IMGS, requires_rapidocr

from uncharted_waters_ocr.ocr import build_engine
from uncharted_waters_ocr.pipeline import Pipeline

TEST_IMAGES = sorted(p for p in IMGS.iterdir() if p.suffix.lower() in {".png", ".jpg", ".jpeg"})

ENGINES = [
    pytest.param("rapidocr", marks=requires_rapidocr),
]


@pytest.fixture(scope="module", params=ENGINES)
def pipeline(request: pytest.FixtureRequest) -> Iterator[Pipeline]:
    yield Pipeline(build_engine(request.param))


def test_there_are_test_images() -> None:
    assert TEST_IMAGES, f"no test images in {IMGS}"


@pytest.mark.parametrize("image", TEST_IMAGES, ids=lambda p: p.name)
def test_pipeline_processes_image_without_errors(pipeline: Pipeline, image: Path) -> None:
    result = pipeline.process(image)

    assert result.errors == []
    assert result.file == str(image)
    assert result.timings.total > 0
