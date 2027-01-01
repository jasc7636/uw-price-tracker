"""Seam 2: the tracked images of other languages than English, read as the worker reads them.

They are those whose ground truth names a language. To test another language, add its images.
"""

import json
from functools import cache
from itertools import groupby
from pathlib import Path
from typing import Any, cast

import cv2
import numpy as np
import pytest

from conftest import GROUND_TRUTH, IMGS, assert_valid_result_document, requires_engine
from videos import read_image, write_video

from uncharted_waters_ocr.models import MARKET_SCREENS
from uncharted_waters_ocr.observation import ObservationProcessor
from uncharted_waters_ocr.ocr import Image, build_engine
from uncharted_waters_ocr.pipeline import Pipeline

pytestmark = [requires_engine("tessdata_fast"), requires_engine("rapidocr")]

TRUTHS: list[dict[str, Any]] = sorted(
    (
        truth
        for path in GROUND_TRUTH.glob("*.json")
        if "language" in (truth := json.loads(path.read_text(encoding="utf-8")))
    ),
    key=lambda truth: (truth["language"], truth["file"]),
)
BY_LANGUAGE = {code: list(truths) for code, truths in groupby(TRUTHS, key=lambda truth: truth["language"])}

type Row = tuple[Any, ...]


@cache
def _processor() -> ObservationProcessor:
    return ObservationProcessor(
        Pipeline(build_engine("tessdata_fast"), fallback=build_engine("rapidocr"), min_confidence=0.5)
    )


def _process(media: Path) -> dict[str, Any]:
    doc: dict[str, Any] = _processor().process(media).document.model_dump(mode="json")
    assert_valid_result_document(doc)
    return doc


def _expected(truth: dict[str, Any]) -> list[Row]:
    """City, good, price, percentage and stock of each card or cell with a price."""
    if truth["screen"] in MARKET_SCREENS:
        city = truth["city_matched"]
        return [(city, c["item_matched"], c["price"], c["price_pct"], c["stock"]) for c in truth["cards"]]
    return [
        (row["city_matched"], good["item_matched"], good["price"], good["price_pct"], None)
        for row in truth["city_rows"]
        for good in row["goods"]
    ]


def _seen(doc: dict[str, Any]) -> list[Row]:
    """The same of each reading. Only those without a visible city may be rejected, and they must be."""
    assert not [r for r in doc["readings"] if r["rejected"] != (r["city"] is None)]
    fields = ("city", "item", "price", "price_pct", "stock")
    return [tuple(None if r[field] is None else r[field]["value"] for field in fields) for r in doc["readings"]]


def _resized(image: Image) -> Image:
    return cast(Image, cv2.resize(image, (1080, 2340), interpolation=cv2.INTER_CUBIC))


@pytest.mark.parametrize("truth", TRUTHS, ids=lambda truth: truth["file"])
def test_an_image_gives_its_language_and_every_city_good_and_number(truth: dict[str, Any]) -> None:
    doc = _process(IMGS / truth["file"])

    assert (doc["language"], doc["screens"]) == (truth["language"], [truth["screen"]])
    assert _seen(doc) == _expected(truth)


@pytest.mark.parametrize("with_unknown", [False, True], ids=["known-screens", "with-an-unknown-screen"])
@pytest.mark.parametrize("language", BY_LANGUAGE)
def test_a_video_of_the_images_gives_the_same(language: str, with_unknown: bool, tmp_path: Path) -> None:
    # One image per screen: in the others, enlarged and compressed, the popup's title bar isn't found yet
    # (.scratch/steady-scroll/issues/02-titles-are-recognised.md).
    truths = list({truth["screen"]: truth for truth in reversed(BY_LANGUAGE[language])}.values())
    images = [_resized(read_image(IMGS / truth["file"])) for truth in truths]
    if with_unknown:
        images.insert(1, np.full_like(images[0], 90))
    write_video(tmp_path / "v.mp4", images, still_seconds=0.75, scroll_seconds=0.25)

    doc = _process(tmp_path / "v.mp4")

    assert doc["language"] == language
    assert ("unknown" in doc["screens"]) == with_unknown
    assert sorted(map(str, _seen(doc))) == sorted(str(row) for truth in truths for row in _expected(truth))
