"""Seam 2: a media file in, one result document out, per installed engine.

Every document is checked against the shared result-document schema (Seam 3).
"""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pytest

from conftest import ENGINE_PARAMS, GROUND_TRUTH, IMGS, RECORDING_FRAME_PREFIX, assert_valid_result_document, requires_engine
from videos import products_info_list, read_image, scrolled_to_the_compass

from uncharted_waters_ocr.models import MARKET_SCREENS
from uncharted_waters_ocr.observation import ObservationProcessor, ProcessingError
from uncharted_waters_ocr.ocr import TESSERACT_ENGINES, build_engine
from uncharted_waters_ocr.pipeline import Pipeline

TEST_IMAGES = sorted(p for p in IMGS.iterdir() if p.suffix.lower() in {".png", ".jpg", ".jpeg"})


def ground_truth(image: Path) -> dict[str, Any]:
    data: dict[str, Any] = json.loads((GROUND_TRUTH / f"{image.stem}.json").read_text(encoding="utf-8"))
    return data


@pytest.fixture(scope="module", params=ENGINE_PARAMS)
def engine_name(request: pytest.FixtureRequest) -> str:
    name: str = request.param
    return name


@pytest.fixture(scope="module")
def processor(engine_name: str) -> Iterator[ObservationProcessor]:
    yield ObservationProcessor(Pipeline(build_engine(engine_name)))


@pytest.fixture(scope="module")
def documents(processor: ObservationProcessor) -> dict[Path, dict[str, Any]]:
    """Every test image's result document, processed once per engine."""
    return {image: processor.process(image).document.model_dump(mode="json") for image in TEST_IMAGES}


def _value(field: dict[str, Any] | None) -> Any:
    return None if field is None else field["value"]


def _expected_readings(truth: dict[str, Any]) -> list[tuple[str | None, str | None, bool]]:
    """(city, good, partial) per market card or priced popup good, in reading order. Without those that are
    cut off and don't show everything."""
    if truth["screen"] in MARKET_SCREENS:
        shown = [(truth["city_matched"], card, card["partial"]) for card in truth["cards"]]
    else:
        shown = [(row["city_matched"], good, row["partial"]) for row in truth["city_rows"] for good in row["goods"]]
    return [
        (city, good["item_matched"], partial)
        for city, good, partial in shown
        if not partial or None not in (city, good["item_matched"], good["price"], good["price_pct"])
    ]


@pytest.mark.parametrize("image", TEST_IMAGES, ids=lambda p: p.name)
def test_result_document_matches_the_schema(documents: dict[Path, dict[str, Any]], image: Path) -> None:
    doc = documents[image]

    assert_valid_result_document(doc)
    assert doc["processing_ms"] > 0


@pytest.mark.parametrize("image", TEST_IMAGES, ids=lambda p: p.name)
def test_result_document_matches_ground_truth(
    engine_name: str, documents: dict[Path, dict[str, Any]], image: Path
) -> None:
    truth, doc = ground_truth(image), documents[image]
    expected = _expected_readings(truth)

    assert (doc["screens"], doc["language"]) == ([truth["screen"]], truth.get("language", "en"))
    cities = [truth["city_matched"]] if truth["screen"] in MARKET_SCREENS else [r["city_matched"] for r in truth["city_rows"]]
    assert doc["cities"] == [city for city in cities if city is not None]
    seen = [(_value(r["city"]), _value(r["item"]), r["partial"]) for r in doc["readings"]]
    assert [(city, partial) for city, _, partial in seen] == [(city, partial) for city, _, partial in expected]
    # Tesseract alone can't read every name in other languages than English. The worker reads those with
    # the RapidOCR fallback, and then test_language_images wants every name.
    without_fallback = truth.get("language", "en") != "en" and engine_name in TESSERACT_ENGINES
    for (_, good, _), (_, expected_good, _) in zip(seen, expected, strict=True):
        assert good == expected_good or (without_fallback and good is None), (seen, expected)
    assert all(r["screen"] == truth["screen"] and [p["frame_ms"] for p in r["locations"]] == [None] for r in doc["readings"])


@pytest.mark.parametrize("image", TEST_IMAGES, ids=lambda p: p.name)
def test_readings_are_rejected_exactly_when_city_or_good_is_unknown(
    documents: dict[Path, dict[str, Any]], image: Path
) -> None:
    for reading in documents[image]["readings"]:
        if reading["city"] is None or reading["city"]["value"] is None:
            assert reading["reason"] == "city_unmatched"
        elif reading["item"] is None or reading["item"]["value"] is None:
            assert reading["reason"] == "item_unmatched"
        elif reading["rejected"]:
            assert reading["reason"] in {"no_price", "implausible"}
            assert reading["reason"] != "implausible" or reading["warnings"], reading


@pytest.mark.parametrize(
    ("name", "goods", "missing"),
    [
        ("snapshot_001.jpg", 10, {"Gold", "Dye"}),
        ("Screenshot_20250403-214939.png", 10, {"Diamonds", "Bananas", "Tin", "Cloth"}),
    ],
)
def test_incomplete_cut_off_cards_give_no_reading_and_no_warning(
    documents: dict[Path, dict[str, Any]], name: str, goods: int, missing: set[str]
) -> None:
    doc = documents[IMGS / name]

    assert len(doc["readings"]) == goods and not any(r["partial"] for r in doc["readings"])
    assert missing.isdisjoint(_value(r["item"]) for r in doc["readings"])
    assert doc["warnings"] == []


@pytest.mark.parametrize("image", TEST_IMAGES, ids=lambda p: p.name)
def test_every_extracted_value_names_the_engine(
    engine_name: str, documents: dict[Path, dict[str, Any]], image: Path
) -> None:
    for reading in documents[image]["readings"]:
        for name in ("city", "item", "price", "price_pct", "stock"):
            field = reading[name]
            if field is not None and field["raw"] is not None:
                assert field["engine"] == engine_name
                assert 0 <= field["confidence"] <= 1


def test_purchase_readings_carry_the_stock(documents: dict[Path, dict[str, Any]]) -> None:
    image = IMGS / "Screenshot_20250403-214939.png"
    truth = [card for card in ground_truth(image)["cards"] if not card["partial"]]

    readings = documents[image]["readings"]

    sold_out = [r for r, card in zip(readings, truth, strict=True) if card["sold_out"]]
    assert sold_out and all(r["stock"] == {"value": 0, "raw": None, "confidence": None, "engine": None} for r in sold_out)
    in_stock = [r for r, card in zip(readings, truth, strict=True) if card["sold_out"] is False]
    assert any(r["stock"] is not None and r["stock"]["value"] for r in in_stock)


def test_an_image_without_a_known_screen_has_no_language(processor: ObservationProcessor, tmp_path: Path) -> None:
    image = tmp_path / "blank.png"
    cv2.imencode(".png", np.zeros((1600, 740, 3), dtype=np.uint8))[1].tofile(image)

    doc = processor.process(image).document.model_dump(mode="json")

    assert_valid_result_document(doc)
    assert (doc["screens"], doc["language"]) == (["unknown"], None)


def test_undecodable_file_raises(processor: ObservationProcessor, tmp_path: Path) -> None:
    broken = tmp_path / "broken.png"
    broken.write_bytes(b"\x89PNG\r\n\x1a\n not really a PNG")

    with pytest.raises(ProcessingError, match="broken.png"):
        processor.process(broken)


EDO = IMGS / "snapshot_002.jpg"
"""The Purchase tab with the compass on top of the stock of Bananas."""


@pytest.fixture(scope="module")
def worker_processor() -> ObservationProcessor:
    """With the worker's engines: tessdata_fast, and RapidOCR for what it can't be trusted on."""
    return ObservationProcessor(
        Pipeline(build_engine("tessdata_fast"), fallback=build_engine("rapidocr"), min_confidence=0.5)
    )


def _readings_of(processor: ObservationProcessor, image: np.ndarray[Any, Any], path: Path) -> dict[str, dict[str, Any]]:
    """The readings of ``image``, saved as ``path``, by their good."""
    cv2.imencode(path.suffix, image)[1].tofile(path)
    doc = processor.process(path).document.model_dump(mode="json")
    assert_valid_result_document(doc)
    assert doc["warnings"] == []
    return {_value(r["item"]): r for r in doc["readings"]}


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
@pytest.mark.parametrize("width", [486, 888, 1004, 1080])
def test_a_stock_under_the_compass_is_unknown(worker_processor: ObservationProcessor, width: int, tmp_path: Path) -> None:
    # The widths of the tracked images.
    image = read_image(EDO)
    size = (width, round(image.shape[0] * width / image.shape[1]))
    interpolation = cv2.INTER_AREA if width < image.shape[1] else cv2.INTER_CUBIC

    readings = _readings_of(worker_processor, cv2.resize(image, size, interpolation=interpolation), tmp_path / "edo.png")

    assert len(readings) == 12
    bananas, peanuts = readings["Bananas"], readings["Peanuts"]
    assert (_value(bananas["price"]), _value(bananas["price_pct"]), bananas["stock"]) == (50, 100, None)
    assert (bananas["partial"], bananas["rejected"], bananas["warnings"]) == (True, False, [])
    assert (_value(peanuts["price"]), _value(peanuts["price_pct"]), _value(peanuts["stock"])) == (112, 102, 29675)
    assert (peanuts["partial"], peanuts["rejected"]) == (True, False)
    assert [good for good, r in readings.items() if r["stock"] is None] == ["Bananas"]


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
@pytest.mark.parametrize(("by", "stock"), [(165, 11385), (180, None)], ids=["just-above", "under-it"])
def test_a_stock_is_only_unknown_if_the_compass_reaches_it(
    worker_processor: ObservationProcessor, by: int, stock: int | None, tmp_path: Path
) -> None:
    readings = _readings_of(worker_processor, scrolled_to_the_compass(read_image(EDO), by), tmp_path / "edo.png")

    tea_leaves, dye = readings["Tea Leaves"], readings["Dye"]
    assert (_value(tea_leaves["price"]), _value(tea_leaves["stock"]), tea_leaves["partial"]) == (448, stock, False)
    assert tea_leaves["warnings"] == []
    assert _value(dye["stock"]) == 14767


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
@pytest.mark.parametrize("by", [244, 247, 250, 253, 256])
def test_a_city_is_read_below_the_last_bit_of_the_one_above_it(
    worker_processor: ObservationProcessor, by: int, tmp_path: Path
) -> None:
    # The title bar's ornament reaches over the gap between the two cards, so they look like one.
    path = tmp_path / "scrolled.png"
    cv2.imencode(".png", products_info_list().scrolled(by))[1].tofile(path)

    doc = worker_processor.process(path).document.model_dump(mode="json")

    assert_valid_result_document(doc)
    assert doc["cities"][:2] == ["Luanda", "Lisbon"]
    assert [r for r in doc["readings"] if r["rejected"] or r["partial"]] == []
    luanda = {_value(r["item"]): _value(r["price"]) for r in doc["readings"] if _value(r["city"]) == "Luanda"}
    assert luanda == {"Gold": 984, "Firearms": 1196}


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
def test_a_price_cut_in_half_gives_no_reading(worker_processor: ObservationProcessor, tmp_path: Path) -> None:
    # The footer hides the lower half of the last row's prices.
    readings = _readings_of(worker_processor, scrolled_to_the_compass(read_image(EDO), 266), tmp_path / "edo.png")

    assert sorted(readings) == ["Alcohol", "Carpets", "Diamonds", "Firearms", "Gold", "Meat", "Medicine", "Tin"]
    assert not any(r["rejected"] for r in readings.values())


RECORDING_FRAMES = sorted(IMGS.glob(f"{RECORDING_FRAME_PREFIX}*"))


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
@pytest.mark.parametrize("image", RECORDING_FRAMES, ids=lambda p: p.name)
def test_the_workers_engines_read_recording_frames_like_their_ground_truth(
    worker_processor: ObservationProcessor, image: Path
) -> None:
    # Frames of real screen recordings, two of them 486 px wide, read as the worker reads them:
    # tessdata_fast, and RapidOCR for what it can't be trusted on.
    truth = ground_truth(image)

    doc = worker_processor.process(image).document.model_dump(mode="json")

    assert_valid_result_document(doc)
    assert (doc["screens"], doc["cities"]) == ([truth["screen"]], [truth["city_matched"]])
    seen = [
        (_value(r["item"]), _value(r["price"]), _value(r["price_pct"]), _value(r["stock"]), r["rejected"])
        for r in doc["readings"]
    ]
    assert seen == [(c["item_matched"], c["price"], c["price_pct"], c["stock"], False) for c in truth["cards"]]
