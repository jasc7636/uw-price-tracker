"""Seam 2 for screen recordings: a video file in, one result document out.

Two real recordings are tracked. The others are generated during the test from the tracked screenshots (``videos.py``):
still moments joined by changes of the screen, or lists that are scrolled. Some tests read the frames with a real
engine; the others with a scripted pipeline that answers, for each frame, what was scripted
for the screenshot it shows, so that votes and stocks can be chosen freely.

Every document is checked against the shared result-document schema (Seam 3).
"""

import json
from pathlib import Path
from typing import Any, cast

import cv2
import numpy as np
import pytest

from conftest import GROUND_TRUTH, IMGS, assert_valid_result_document, requires_engine
from videos import (
    FrameWatch,
    Pause,
    ScrollingList,
    boston_list,
    cape_town_list,
    nearest_still,
    products_info_list,
    read_image,
    scrolled_to_the_compass,
    steadily,
    write_frames,
    write_scrolling,
    write_video,
)

from uncharted_waters_ocr.image_text import ImageText
from uncharted_waters_ocr.models import BBox, ImageResult, MarketCard
from uncharted_waters_ocr.observation import ObservationProcessor, Processed, ProcessingError
from uncharted_waters_ocr.ocr import Image, OcrEngine, TextLine
from uncharted_waters_ocr.pipeline import Pipeline
from uncharted_waters_ocr.result_document import Location, Reading
from uncharted_waters_ocr.rules import Rules, default_rules
from uncharted_waters_ocr.video import VideoSettings

BOSTON_TOP = IMGS / "Screenshot_20250403-212831.png"
"""Boston's Purchase tab, scrolled to the top."""
BOSTON_DOWN = IMGS / "Screenshot_20250403-212847.png"
"""The same list scrolled down by two rows: Pearls to Dye are on both."""
EDO = IMGS / "snapshot_002.jpg"
"""Edo's Purchase tab. The compass at the bottom left reaches over a card."""
CAPE_TOWN = IMGS / "Screenshot_20251103-174706.png"
"""Cape Town's Sell tab."""
POPUP = IMGS / "snapshot_101.jpg"
"""A Products Info popup."""

TITLE_PLATE = (0, 105, 300, 100)
"""``(x, y, width, height)`` around the city name on the 1080-pixel-wide market screenshots."""


class RecordingPipeline:
    """Reads frames with ``inner`` and records each frame it was given to read."""

    def __init__(self, inner: Pipeline) -> None:
        self._inner = inner
        self.frames: list[Image] = []

    @property
    def rules(self) -> Rules:
        return self._inner.rules

    def process(self, source: Path | Image, name: str | None = None) -> ImageResult:
        raise AssertionError("the frames of a video are read and interpreted in two steps")

    def read(self, image: Image, name: str | None = None) -> ImageText:
        self.frames.append(image)
        return self._inner.read(image, name)

    def interpret(self, text: ImageText, image: Image, language: str | None) -> ImageResult:
        return self._inner.interpret(text, image, language)


class ScriptedPipeline:
    """Answers each frame with the result scripted for the still it shows."""

    def __init__(self, stills: list[Image], results: list[ImageResult]) -> None:
        self._stills = stills
        self._results = results
        self._read: dict[str, int] = {}
        """The still that each frame read showed, by the frame's name."""
        self.shown: list[int] = []
        """The still each frame given to read showed, in order."""
        self.sizes: list[tuple[int, int]] = []
        """The width and height of each frame given."""

    @property
    def rules(self) -> Rules:
        return default_rules()

    def process(self, source: Path | Image, name: str | None = None) -> ImageResult:
        assert not isinstance(source, Path), "only a screenshot is passed as a file"
        return self.interpret(self.read(source, name), source, None)

    def read(self, image: Image, name: str | None = None) -> ImageText:
        index, distance = nearest_still(image, self._stills)
        assert distance < 5, f"frame {name} shows none of the stills (it's {distance:.1f} from the nearest)"
        self.shown.append(index)
        self.sizes.append((image.shape[1], image.shape[0]))
        text = ImageText(name or "frame")
        self._read[text.file] = index
        return text

    def interpret(self, text: ImageText, image: Image, language: str | None) -> ImageResult:
        index = self._read[text.file]
        assert nearest_still(image, self._stills)[0] == index, f"{text.file} comes with the image of another frame"
        return self._results[index].model_copy(deep=True, update={"file": text.file})


def _card(
    item: str,
    price: int,
    pct: int,
    confidence: float = 0.9,
    stock: int | None = None,
    partial: bool = False,
    bbox: BBox = (10, 800, 400, 180),
) -> MarketCard:
    line = f"Price {price} ({pct}%)"
    weights = {"Pearls": 68, "Fish": 5, "Agate": 100}
    card = MarketCard(
        partial=partial,
        bbox=bbox,
        item_raw=item,
        item_matched=item,
        item_score=100,
        price_raw=line,
        price=price,
        price_pct=pct,
        weight=weights.get(item),
        confidence={"item": 0.95, "price": confidence, "price_pct": confidence},
        engines={"item": "scripted", "price": "scripted", "price_pct": "scripted"},
    )
    if stock is not None:
        card.stock_raw, card.stock = str(stock), stock
        card.sold_out = stock == 0
        card.confidence["stock"], card.engines["stock"] = 0.9, "scripted"
    return card


def _market(city: str, *cards: MarketCard) -> ImageResult:
    return ImageResult(
        file="",
        engine="scripted",
        screen="purchase",
        city_raw=city,
        city_matched=city,
        city_score=100,
        city_confidence=0.95,
        city_engine="scripted",
        cards=list(cards),
    )


def _value(field: dict[str, Any] | None) -> Any:
    return None if field is None else field["value"]


def _place(reading: dict[str, Any]) -> dict[str, Any]:
    """The only place of a reading, which matches."""
    (place,) = reading["locations"]
    assert place["matches"] is True
    return cast(dict[str, Any], place)


def _only_place(reading: Reading) -> Location:
    """As ``_place``, for a reading that isn't dumped."""
    (place,) = reading.locations
    assert place.matches
    return place


def _pause_of(ms: int, pauses: list[Pause]) -> int:
    hits = [i for i, pause in enumerate(pauses) if ms in pause]
    assert len(hits) == 1, f"{ms} ms lies in no pause {pauses}"
    return hits[0]


def _places_in(processed: Processed, pauses: list[Pause]) -> dict[str, list[tuple[int, bool]]]:
    """The places of each reading, by the good's raw name: the pause of each, and whether it matches. At least
    one of them does, and there is a picture for exactly the frames that have one."""
    readings = processed.document.readings
    assert_valid_result_document(processed.document.model_dump(mode="json"))
    times = {place.frame_ms for reading in readings for place in reading.locations if place.frame_ms is not None}
    assert list(processed.pictures) == sorted(times)
    places = {
        r.item.raw: [(_pause_of(p.frame_ms, pauses), p.matches) for p in r.locations if p.frame_ms is not None]
        for r in readings
        if r.item
    }
    assert len(places) == len(readings), "the goods' names tell the readings apart"
    return places


def _seen_in(processed: Processed, pauses: list[Pause]) -> dict[str, list[int]]:
    """The pauses in which each reading has its places, by the good's raw name. All places match."""
    places = _places_in(processed, pauses)
    assert all(matches for seen in places.values() for _, matches in seen)
    return {good: [pause for pause, _ in seen] for good, seen in places.items()}


@pytest.fixture(scope="module")
def stills() -> dict[str, Image]:
    return {
        "boston_top": read_image(BOSTON_TOP),
        "boston_down": read_image(BOSTON_DOWN),
        "cape_town": read_image(CAPE_TOWN),
        "popup": read_image(POPUP),
    }


# --- read with a real engine ----------------------------------------------------------


@pytest.fixture(scope="module")
def pipeline() -> Pipeline:
    from uncharted_waters_ocr.ocr import build_engine

    return Pipeline(build_engine("tessdata_fast"))


@requires_engine("tessdata_fast")
def test_a_good_in_two_still_moments_is_read_once(stills: dict[str, Image], pipeline: Pipeline, tmp_path: Path) -> None:
    video = tmp_path / "boston.mp4"
    frames = [stills["boston_top"], stills["boston_down"]]
    pauses = write_video(video, frames)
    recording = RecordingPipeline(pipeline)

    doc = ObservationProcessor(recording).process(video).document.model_dump(mode="json")

    assert_valid_result_document(doc)
    # Only the two still moments were read, not the change between them.
    assert [nearest_still(frame, frames)[0] for frame in recording.frames] == [0, 1]
    assert all(nearest_still(frame, frames)[1] < 5 for frame in recording.frames)
    assert doc["screens"] == ["purchase"] and doc["cities"] == ["Boston"]
    accepted = [r for r in doc["readings"] if not r["rejected"]]
    goods = [_value(r["item"]) for r in accepted]
    assert len(goods) == len(set(goods)), f"a good was read more than once: {goods}"
    assert all(_value(r["city"]) == "Boston" for r in accepted)
    # On both stills: one reading each, with a place in each of the two pauses.
    for good, price in [("Pearls", 813), ("Fish", 76), ("Alcohol", 927), ("Tobacco", 546), ("Dye", 293)]:
        (reading,) = [r for r in accepted if _value(r["item"]) == good]
        assert _value(reading["price"]) == price
        assert [_pause_of(place["frame_ms"], pauses) for place in reading["locations"]] == [0, 1]
    # Only on the first still, or only on the second.
    assert {"Diamonds", "Agate"} <= set(goods) and {"Firearms", "Cloth"} <= set(goods)
    for good, pause in [("Agate", 0), ("Firearms", 1)]:
        (reading,) = [r for r in accepted if _value(r["item"]) == good]
        assert _pause_of(_place(reading)["frame_ms"], pauses) == pause


@requires_engine("tessdata_fast")
def test_a_card_takes_its_city_only_from_its_own_frame(
    stills: dict[str, Image], pipeline: Pipeline, tmp_path: Path
) -> None:
    video = tmp_path / "cities.mp4"
    no_city = stills["boston_down"].copy()
    x, y, w, h = TITLE_PLATE
    no_city[y : y + h, x : x + w] = (40, 40, 40)
    pauses = write_video(video, [stills["cape_town"], no_city])

    doc = ObservationProcessor(pipeline).process(video).document.model_dump(mode="json")

    assert_valid_result_document(doc)
    assert doc["cities"] == ["Cape Town"]
    second = [r for r in doc["readings"] if _pause_of(_place(r)["frame_ms"], pauses) == 1]
    assert second, "the second still's cards are read"
    for reading in second:
        assert _value(reading["city"]) is None, reading
        assert reading["rejected"] and reading["reason"] == "city_unmatched", reading
    first = [r for r in doc["readings"] if _pause_of(_place(r)["frame_ms"], pauses) == 0]
    assert any(not r["rejected"] and _value(r["city"]) == "Cape Town" for r in first)


@requires_engine("tessdata_fast")
def test_a_stock_under_the_compass_comes_from_an_earlier_frame(pipeline: Pipeline, tmp_path: Path) -> None:
    video = tmp_path / "compass.mp4"
    edo = read_image(EDO)
    later = edo.copy()
    later[1520:1562, 45:176] = edo[938:980, 45:176]  # Tea Leaves now have the stock of Firearms, 6135
    pauses = write_video(video, [edo, scrolled_to_the_compass(later, 180)])

    processed = ObservationProcessor(pipeline).process(video)

    (tea_leaves,) = [r for r in processed.document.readings if r.item and r.item.value == "Tea Leaves"]
    assert tea_leaves.price and tea_leaves.price.value == 448 and not tea_leaves.partial
    assert tea_leaves.stock and tea_leaves.stock.value == 11385
    assert tea_leaves.warnings == []
    places = [(_pause_of(place.frame_ms or 0, pauses), place.matches) for place in tea_leaves.locations]
    assert (0, True) in places and (1, True) not in places


class FailingEngine:
    """``tessdata_fast``, except that its first ``failures`` reads fail: it has a bug."""

    name = "failing"

    def __init__(self, engine: OcrEngine, failures: int) -> None:
        self._engine, self._failures = engine, failures

    def read_block(self, image: Image) -> list[TextLine]:
        self._fail()
        return self._engine.read_block(image)

    def read_line(self, image: Image, allowlist: str | None = None, white_text: bool = False) -> TextLine | None:
        self._fail()
        return self._engine.read_line(image, allowlist, white_text)

    def _fail(self) -> None:
        if self._failures > 0:
            self._failures -= 1
            raise TypeError("a bug in the engine")


@requires_engine("tessdata_fast")
def test_a_frame_that_cannot_be_read_costs_only_its_own_readings(stills: dict[str, Image], tmp_path: Path) -> None:
    from uncharted_waters_ocr.ocr import build_engine

    video = tmp_path / "failing.mp4"
    pauses = write_video(video, [stills["cape_town"], stills["boston_down"]])
    # The first thing read in a frame tells its screen, so the first frame fails with it.
    pipeline = Pipeline(FailingEngine(build_engine("tessdata_fast"), failures=1))

    doc = ObservationProcessor(pipeline).process(video).document.model_dump(mode="json")

    assert_valid_result_document(doc)
    (warning,) = doc["warnings"]
    assert "couldn't be read" in warning and "bug" not in warning
    assert doc["cities"] == ["Boston"] and doc["readings"]
    assert {_pause_of(_place(r)["frame_ms"], pauses) for r in doc["readings"]} == {1}


@requires_engine("tessdata_fast")
@pytest.mark.parametrize(
    ("failures", "fallback_failures", "given"),
    [
        pytest.param(0, 0, 6, id="nothing fails"),
        pytest.param(3, 0, 3, id="reading fails"),  # so nothing is interpreted
        pytest.param(0, 3, 6, id="interpreting fails"),
    ],
)
def test_only_one_full_size_frame_is_in_memory_at_a_time(
    stills: dict[str, Image], tmp_path: Path, failures: int, fallback_failures: int, given: int
) -> None:
    from uncharted_waters_ocr.ocr import build_engine

    video = tmp_path / "memory.mp4"
    write_video(video, [stills["boston_top"], stills["cape_town"], stills["boston_down"]])
    engine = build_engine("tessdata_fast")
    fallback = FailingEngine(engine, fallback_failures)
    # Nothing is that certain, so the fallback is needed in every frame.
    watch = FrameWatch(Pipeline(FailingEngine(engine, failures), fallback=fallback, min_confidence=1.0))

    document = ObservationProcessor(watch).process(video).document

    assert len(document.warnings) >= failures + fallback_failures
    assert watch.held == [1] * given


RECORDING = IMGS / "screencapture_after_reset.mp4"
"""A real 6-minute screen recording (486 x 1080, 28 MB) of six cities' markets."""


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
def test_a_real_recording_against_its_ground_truth(both_engines: Pipeline) -> None:
    truth = json.loads((GROUND_TRUTH / f"{RECORDING.stem}.json").read_text(encoding="utf-8"))
    expected = {(r["city"], r["item"]): r for r in truth["readings"]}

    processed = ObservationProcessor(both_engines).process(RECORDING)
    doc = processed.document.model_dump(mode="json")

    assert_valid_result_document(doc)
    assert doc["language"] == "en"
    found = {(_value(r["city"]), _value(r["item"])): r for r in doc["readings"] if not r["rejected"]}
    assert set(found) <= set(expected), f"readings of goods the recording doesn't show: {set(found) - set(expected)}"
    wrong_prices = [
        (key, (_value(r["price"]), _value(r["price_pct"])), (expected[key]["price"], expected[key]["price_pct"]))
        for key, r in found.items()
        if (_value(r["price"]), _value(r["price_pct"])) != (expected[key]["price"], expected[key]["price_pct"])
    ]
    assert wrong_prices == []
    assert sorted(set(expected) - set(found)) == [], "goods the recording shows but weren't read"
    wrong_stocks = [
        (key, _value(r["stock"]), expected[key]["stock"])
        for key, r in found.items()
        if expected[key]["stock"] is not None and _value(r["stock"]) != expected[key]["stock"]
    ]
    assert wrong_stocks == []
    frames_of = [{p["frame_ms"] for p in r["locations"] if p["matches"]} for r in doc["readings"]]
    assert all(frames_of), "every reading has a matching place"
    kept = {p["frame_ms"] for r in doc["readings"] for p in r["locations"]}
    assert [ms for ms in sorted(kept) if {ms} not in frames_of] == [], "frames that no reading needs"
    assert list(processed.pictures) == sorted(kept)


STEADY_SCROLL = IMGS / "steady_scroll_es.mp4"
"""8 seconds of a Spanish recording (1004 x 2176): Products Info, scrolled without a single pause."""


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
def test_a_list_that_is_scrolled_without_a_pause_is_read_completely(both_engines: Pipeline) -> None:
    truth = json.loads((GROUND_TRUTH / f"{STEADY_SCROLL.stem}.json").read_text(encoding="utf-8"))

    doc = ObservationProcessor(both_engines).process(STEADY_SCROLL).document.model_dump(mode="json")

    assert_valid_result_document(doc)
    assert doc["language"] == truth["language"] == "es"
    assert doc["warnings"] == [] and [r for r in doc["readings"] if r["rejected"]] == []
    found = sorted(tuple(_value(r[key]) for key in ("city", "item", "price", "price_pct", "stock")) for r in doc["readings"])
    assert found == sorted((r["city"], r["item"], r["price"], r["price_pct"], r["stock"]) for r in truth["readings"])


type Values = dict[tuple[str, str], tuple[int, int, int | None]]
"""Price, percentage and stock by city and good."""


def _labelled(*images: str) -> Values:
    """What the ground truth of ``images`` says about the goods that are fully visible in one of them."""
    values: Values = {}
    for name in images:
        truth = json.loads((GROUND_TRUTH / f"{name}.json").read_text(encoding="utf-8"))
        cards = [(truth.get("city_matched"), card) for card in truth.get("cards", [])]
        cards += [(row["city_matched"], good) for row in truth.get("city_rows", []) if not row["partial"] for good in row["goods"]]
        for city, card in cards:
            if card["price"] is not None and not card.get("partial"):
                values[city, card["item_matched"]] = (card["price"], card["price_pct"], card.get("stock"))
    return values


def _accepted(doc: dict[str, Any]) -> Values:
    """The readings of a recording in which every fully visible good can be read: none is rejected."""
    assert_valid_result_document(doc)
    assert [r for r in doc["readings"] if r["rejected"]] == []
    return {
        (_value(r["city"]), _value(r["item"])): (_value(r["price"]), _value(r["price_pct"]), _value(r["stock"]))
        for r in doc["readings"]
    }


@pytest.fixture(scope="module")
def both_engines() -> Pipeline:
    """Reads as the worker does."""
    from uncharted_waters_ocr.ocr import build_engine

    return Pipeline(build_engine("tessdata_fast"), fallback=build_engine("rapidocr"), min_confidence=0.5)


@pytest.fixture(scope="module")
def cities() -> ScrollingList:
    return products_info_list()


TURKISH_CITIES = ("turkish_products_info", "turkish_products_info_building")
BOSTON = (BOSTON_TOP.stem, BOSTON_DOWN.stem)


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
@pytest.mark.parametrize(
    "way",
    [
        pytest.param([(0.0, 1.0, 4)], id="down"),
        pytest.param([(1.0, 0.0, 4)], id="up"),
        pytest.param([(0.0, 0.0, 1), (0.0, 0.4, 2), (0.4, 0.4, 1), (0.4, 1.0, 2), (1.0, 1.0, 1)], id="with-pauses"),
        pytest.param([(0.4, 1.0, 2), (1.0, 0.0, 3)], id="down-and-up-again"),
        pytest.param([(0.0, 1.0, 1)], id="quickly"),
    ],
)
def test_all_goods_of_a_scrolled_list_are_read(
    way: list[tuple[float, float, float]], cities: ScrollingList, both_engines: Pipeline, tmp_path: Path
) -> None:
    video = tmp_path / "scrolled.mp4"
    # The first frame is already part of the scrolling, where the way doesn't begin with a pause. The list rests
    # at the end: what comes into view in the last moment of a recording may be missed.
    positions = [at for a, b, seconds in way for at in steadily(round(a * cities.end), round(b * cities.end), seconds)]
    write_scrolling(video, cities, positions + positions[-1:] * 10)

    doc = ObservationProcessor(both_engines).process(video).document.model_dump(mode="json")

    assert _accepted(doc) == _labelled(*TURKISH_CITIES)
    assert doc["language"] == "tr" and doc["screens"] == ["products_info"] and doc["warnings"] == []


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
def test_all_goods_of_a_scrolled_market_are_read(both_engines: Pipeline, tmp_path: Path) -> None:
    video = tmp_path / "market.mp4"
    boston = boston_list()
    write_scrolling(video, boston, steadily(0, boston.end, 2) + [boston.end] * 10)

    doc = ObservationProcessor(both_engines).process(video).document.model_dump(mode="json")

    assert _accepted(doc) == _labelled(*BOSTON)


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
def test_a_fast_flick_loses_nothing_of_the_views_before_and_after_it(
    cities: ScrollingList, both_engines: Pipeline, tmp_path: Path
) -> None:
    video = tmp_path / "flick.mp4"
    write_scrolling(video, cities, [0] * 20 + [cities.end // 2] + [cities.end] * 20)
    recording = RecordingPipeline(both_engines)

    doc = ObservationProcessor(recording).process(video).document.model_dump(mode="json")

    assert [nearest_still(f, [cities.scrolled(0), cities.scrolled(cities.end)])[0] for f in recording.frames] == [0, 1]
    assert _accepted(doc) == _labelled(*TURKISH_CITIES)


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
@pytest.mark.parametrize("fading", [0, 6], ids=["at-once", "fading"])
def test_no_good_gets_the_city_of_another_screen_when_the_screen_changes_while_scrolling(
    fading: int, both_engines: Pipeline, tmp_path: Path
) -> None:
    video = tmp_path / "change.mp4"
    boston, cape_town = boston_list(), cape_town_list()
    before = [boston.scrolled(at) for at in steadily(0, 300, 1)]
    after = [cape_town.scrolled(at) for at in steadily(0, cape_town.end, 1)]
    shares = np.linspace(0, 1, fading + 2)[1:-1]
    between = [cast(Image, cv2.addWeighted(after[0], share, before[-1], 1 - share, 0)) for share in shares]
    write_frames(video, before + between + after + between[::-1] + before[::-1])

    doc = ObservationProcessor(both_engines).process(video).document.model_dump(mode="json")

    found = _accepted(doc)
    expected = _labelled(*BOSTON, CAPE_TOWN.stem)
    assert {key: values for key, values in found.items() if expected.get(key) != values} == {}
    assert {city for city, _ in found} == {"Boston", "Cape Town"}


@requires_engine("tessdata_fast")
@requires_engine("rapidocr")
def test_the_frame_cap_counts_the_frames_of_scrolling_too(
    cities: ScrollingList, both_engines: Pipeline, tmp_path: Path
) -> None:
    video = tmp_path / "scrolled-cap.mp4"
    write_scrolling(video, cities, [0] * 20 + steadily(0, cities.end, 3) + [cities.end] * 20)
    recording = RecordingPipeline(both_engines)

    doc = ObservationProcessor(recording, VideoSettings(max_ocr_frames=3)).process(video).document.model_dump(mode="json")

    assert len(recording.frames) == 3
    (warning,) = doc["warnings"]
    assert "VIDEO_MAX_OCR_FRAMES" in warning and "still" not in warning
    assert _accepted(doc).items() <= _labelled(*TURKISH_CITIES).items()


# --- read with a scripted pipeline ----------------------------------------------------


def test_two_pauses_get_exactly_two_ocr_frames(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "two.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    write_video(video, frames, still_seconds=2.0)
    scripted = ScriptedPipeline(frames, [_market("Boston", _card("Pearls", 813, 108)), _market("Cape Town")])

    doc = ObservationProcessor(scripted).process(video).document.model_dump(mode="json")

    assert scripted.shown == [0, 1]
    assert_valid_result_document(doc)
    assert doc["screens"] == ["purchase"] and doc["cities"] == ["Boston", "Cape Town"]


def test_a_view_that_barely_changed_is_not_read_again(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "timer.mp4"
    # The same Cape Town list, a few seconds later: only the timer has moved on.
    frames = [stills["cape_town"], read_image(IMGS / "Screenshot_20251103-175010.png"), stills["boston_top"]]
    write_video(video, frames)
    scripted = ScriptedPipeline(frames, [_market("Cape Town"), _market("Cape Town"), _market("Boston")])

    doc = ObservationProcessor(scripted).process(video).document

    assert len(scripted.shown) == 2 and scripted.shown[-1] == 2, scripted.shown
    assert_valid_result_document(doc.model_dump(mode="json"))


def test_a_return_to_an_earlier_view_is_read_again(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "back.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    write_video(video, [frames[0], frames[1], frames[0]])
    scripted = ScriptedPipeline(frames, [_market("Boston"), _market("Cape Town")])

    doc = ObservationProcessor(scripted).process(video).document

    assert scripted.shown == [0, 1, 0]
    assert_valid_result_document(doc.model_dump(mode="json"))


def test_a_good_seen_in_several_frames_becomes_one_reading_of_its_latest_price(
    stills: dict[str, Image], tmp_path: Path
) -> None:
    # Prices change within a recording when it spans a price reset; the latest are the ones
    # that count, even when an earlier read was more confident.
    video = tmp_path / "latest.mp4"
    frames = [stills["boston_top"], stills["cape_town"], stills["popup"]]
    pauses = write_video(video, frames)
    results = [
        _market("Boston", _card("Pearls", 818, 109, confidence=0.9, stock=7465, bbox=(3, 6, 9, 12))),
        _market("Boston", _card("Pearls", 813, 108, confidence=0.5, stock=7400, bbox=(30, 60, 300, 150))),
        _market("Boston", _card("Pearls", 813, 108, confidence=0.3, bbox=(33, 63, 303, 153))),
    ]

    doc = ObservationProcessor(ScriptedPipeline(frames, results)).process(video).document.model_dump(mode="json")

    assert_valid_result_document(doc)
    (reading,) = doc["readings"]
    # The last frame's 813 (108%), with the highest confidence of the frames that show it.
    assert (_value(reading["price"]), _value(reading["price_pct"])) == (813, 108)
    assert reading["price"]["confidence"] == 0.5 and reading["price_pct"]["confidence"] == 0.5
    # The stock of the latest frame that has one; the third frame's stock wasn't read.
    assert _value(reading["stock"]) == 7400
    # Where the most confident of those frames shows it.
    assert _pause_of(_place(reading)["frame_ms"], pauses) == 1
    assert _place(reading)["bbox"] == [20, 40, 200, 100], "in the picture, which is 720 instead of 1080 pixels wide"
    assert not reading["rejected"]
    assert "frames disagree on price and percentage: 818 (109%) in 1 frame, 813 (108%) in 2 frames" in reading["warnings"]


def test_two_overlapping_views_of_a_list_keep_two_frames_and_goods_in_both_have_two_places(
    stills: dict[str, Image], tmp_path: Path
) -> None:
    video = tmp_path / "overlap.mp4"
    frames = [stills["boston_top"], stills["boston_down"]]
    pauses = write_video(video, frames)
    results = [
        _market("Boston", _card("Agate", 1000, 100), _card("Pearls", 813, 108, bbox=(30, 900, 300, 150))),
        _market("Boston", _card("Pearls", 813, 108, bbox=(30, 300, 300, 150)), _card("Fish", 76, 109)),
    ]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    assert _seen_in(processed, pauses) == {"Agate": [0], "Pearls": [0, 1], "Fish": [1]}
    pearls = processed.document.readings[1]
    assert [place.bbox for place in pearls.locations] == [(20, 600, 200, 100), (20, 200, 200, 100)]


def test_of_frames_that_show_the_same_only_the_first_is_kept(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "same.mp4"
    frames = [stills["boston_top"], stills["cape_town"], stills["popup"]]
    pauses = write_video(video, frames)
    results = [
        _market("Boston", _card("Pearls", 813, 108, confidence=confidence), _card("Fish", 76, 109, confidence=confidence))
        for confidence in (0.5, 0.9, 0.7)
    ]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    assert _seen_in(processed, pauses) == {"Pearls": [0], "Fish": [0]}
    # Still the confidence of the frame that was surest.
    assert [r.price and r.price.confidence for r in processed.document.readings] == [0.9, 0.9]


def test_a_frame_that_the_later_ones_make_unnecessary_is_dropped(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "unnecessary.mp4"
    frames = [stills["boston_top"], stills["cape_town"], stills["popup"]]
    pauses = write_video(video, frames)
    # The middle frame has the most goods, but the other two have all of them, and each has one of its own.
    below = [("Alcohol", 927, 109), ("Tobacco", 546, 109)]
    results = [
        _market("Boston", _card("Agate", 1000, 100), _card("Pearls", 813, 108), _card("Fish", 76, 109)),
        _market("Boston", *(_card(*good) for good in [("Pearls", 813, 108), ("Fish", 76, 109), *below])),
        _market("Boston", _card("Dye", 293, 98), *(_card(*good) for good in below)),
    ]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    assert _seen_in(processed, pauses) == {
        "Agate": [0], "Pearls": [0], "Fish": [0], "Dye": [2], "Alcohol": [2], "Tobacco": [2]
    }  # fmt: skip


@pytest.mark.parametrize(
    ("sightings", "final", "matching"),
    [
        ([_card("Pearls", 813, 108, stock=850), _card("Pearls", 813, 108, stock=713)], (813, 713), [1]),
        ([_card("Pearls", 818, 109, stock=850), _card("Pearls", 813, 108, stock=850)], (813, 850), [1]),
        ([_card("Pearls", 813, 108), _card("Pearls", 813, 108, stock=850)], (813, 850), [1]),
        ([_card("Pearls", 813, 108, stock=850), _card("Pearls", 813, 108)], (813, 850), [0]),
        ([_card("Pearls", 813, 108, stock=850), _card("Pearls", 813, 108, stock=0)], (813, 0), [1]),
        ([_card("Pearls", 818, 109), _card("Pearls", 813, 108)], (813, None), [1]),
        ([_card("Pearls", 813, 108, stock=850, partial=True), _card("Pearls", 813, 108, stock=850)], (813, 850), [1]),
        (
            [_card("Pearls", 818, 109, stock=850, partial=True), _card("Pearls", 813, 108, stock=850, partial=True)],
            (813, 850),
            [1],
        ),
    ],
    ids=[
        "the-stock-changes",
        "the-price-changes",
        "the-stock-is-covered-first",
        "the-stock-is-covered-later",
        "it-sells-out",
        "no-stock-is-known",
        "it-is-cut-off-first",
        "it-is-always-cut-off",
    ],
)
def test_a_good_has_its_place_where_its_final_values_were_read(
    stills: dict[str, Image],
    tmp_path: Path,
    sightings: list[MarketCard],
    final: tuple[int, int | None],
    matching: list[int],
) -> None:
    video = tmp_path / "matching.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)

    processed = ObservationProcessor(
        ScriptedPipeline(frames, [_market("Boston", card) for card in sightings])
    ).process(video)

    assert _seen_in(processed, pauses) == {"Pearls": matching}
    (reading,) = processed.document.readings
    assert (reading.price and reading.price.value, reading.stock and reading.stock.value) == final
    assert reading.partial == sightings[matching[0]].partial


def test_without_a_frame_with_all_final_values_one_with_the_final_stock_is_kept_too(
    stills: dict[str, Image], tmp_path: Path
) -> None:
    video = tmp_path / "apart.mp4"
    frames = [stills["boston_top"], stills["cape_town"], stills["popup"]]
    pauses = write_video(video, frames)
    pearls = _card("Pearls", 813, 108)
    results = [
        _market("Boston", _card("Pearls", 818, 109, stock=850)),
        _market("Boston", pearls, _card("Agate", 1000, 100)),
        _market("Boston", pearls, _card("Fish", 76, 109)),
    ]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    assert _places_in(processed, pauses) == {
        "Pearls": [(0, False), (1, True), (2, True)], "Agate": [(1, True)], "Fish": [(2, True)]
    }  # fmt: skip
    stock = processed.document.readings[0].stock
    assert stock and stock.value == 850


def _rejected(card: MarketCard, **misread: Any) -> MarketCard:
    """``card``, recognised as its good, but with a weight that isn't the good's."""
    return card.model_copy(update={"weight": 1, **misread})


def _without_price(card: MarketCard) -> MarketCard:
    return card.model_copy(update={"price": None, "price_pct": None, "price_raw": None})


@pytest.mark.parametrize(
    "elsewhere",
    [
        _card("Pearls", 813, 108, stock=850),
        _card("Pearls", 818, 109, stock=713),
        _card("Pearls", 813, 108),
        _card("Pearls", 813, 108, stock=713, partial=True),
        _rejected(_card("Pearls", 813, 108, stock=713)),
        _rejected(_card("Pearls", 813, 108), price=None, price_pct=None, price_raw=None),
        _without_price(_card("Pearls", 813, 108, partial=True)),
    ],
    ids=[
        "the-stock-changes", "the-price-changes", "the-stock-is-covered", "it-is-cut-off", "it-is-misread", "no-price",
        "its-price-is-cut-off",
    ],
)
def test_a_good_has_a_place_that_does_not_match_on_a_kept_frame_without_its_final_values(
    stills: dict[str, Image], tmp_path: Path, elsewhere: MarketCard
) -> None:
    video = tmp_path / "dashed.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)
    elsewhere = elsewhere.model_copy(update={"bbox": (30, 300, 300, 150)})
    # Agate keeps the first frame.
    results = [
        _market("Boston", elsewhere, _card("Agate", 1000, 100)),
        _market("Boston", _card("Pearls", 813, 108, stock=713)),
    ]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    assert _places_in(processed, pauses) == {"Pearls": [(0, False), (1, True)], "Agate": [(0, True)]}
    pearls = processed.document.readings[0]
    assert not pearls.rejected and not pearls.partial
    assert (pearls.price and pearls.price.value, pearls.stock and pearls.stock.value) == (813, 713)
    assert pearls.locations[0].bbox == (20, 200, 200, 100)


def test_the_place_on_a_frame_that_shows_a_good_twice_is_where_it_was_not_misread(
    stills: dict[str, Image], tmp_path: Path
) -> None:
    video = tmp_path / "twice-misread.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)
    misread = _rejected(_card("Pearls", 76, 109, bbox=(30, 300, 300, 150)))
    results = [
        _market("Boston", misread, _card("Pearls", 813, 108, stock=850, bbox=(30, 900, 300, 150)), _card("Agate", 1000, 100)),
        _market("Boston", misread, _card("Pearls", 813, 108, stock=713, bbox=(30, 900, 300, 150))),
    ]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    assert _places_in(processed, pauses) == {"Pearls": [(0, False), (1, True)], "Agate": [(0, True)]}
    assert [place.bbox for place in processed.document.readings[0].locations] == [(20, 600, 200, 100)] * 2


def test_a_good_has_only_one_place_on_a_frame_that_shows_it_twice(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "twice.mp4"
    frames = [stills["boston_top"]]
    pauses = write_video(video, frames)
    twice = [_card("Pearls", 813, 108, bbox=(30, 300, 300, 150)), _card("Pearls", 813, 108, bbox=(30, 900, 300, 150))]

    processed = ObservationProcessor(ScriptedPipeline(frames, [_market("Boston", *twice)])).process(video)

    assert _seen_in(processed, pauses) == {"Pearls": [0]}
    assert _only_place(processed.document.readings[0]).bbox == (20, 200, 200, 100)


def test_the_screen_of_a_reading_is_that_of_its_first_place(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "screens.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)
    sell = _market("Boston", _card("Pearls", 813, 108, confidence=0.9))
    sell.screen = "sell"

    processed = ObservationProcessor(
        ScriptedPipeline(frames, [_market("Boston", _card("Pearls", 813, 108, confidence=0.5)), sell])
    ).process(video)

    assert _seen_in(processed, pauses) == {"Pearls": [0]}
    assert processed.document.readings[0].screen == "purchase"


def test_the_frame_of_a_rejected_reading_is_kept(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "rejected-frame.mp4"
    frames = [stills["boston_top"], stills["cape_town"], stills["popup"]]
    pauses = write_video(video, frames)
    unknown = _card("Qwerty", 813, 108)
    unknown.item_matched = None
    pearls, fish = _card("Pearls", 813, 108), _card("Fish", 76, 109)
    results = [_market("Boston", pearls), _market("Boston", pearls, unknown), _market("Boston", fish, unknown)]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    # Its frame makes the first one unnecessary. Its repeat on the last frame is no place of it.
    assert _seen_in(processed, pauses) == {"Pearls": [1], "Qwerty": [1], "Fish": [2]}


def test_agreeing_frames_add_no_warning(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "agree.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    write_video(video, frames)
    card = _card("Pearls", 813, 108)

    doc = ObservationProcessor(ScriptedPipeline(frames, [_market("Boston", card), _market("Boston", card)])).process(
        video
    ).document

    assert_valid_result_document(doc.model_dump(mode="json"))
    (reading,) = doc.readings
    assert reading.warnings == []


def test_cut_off_cards_count_only_without_a_full_view(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "partial.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)
    results = [
        _market("Boston", _card("Pearls", 813, 108, confidence=0.5), _card("Fish", 76, 109, partial=True)),
        _market("Boston", _card("Pearls", 818, 109, confidence=0.99, partial=True), _card("Fish", 76, 109, partial=True)),
    ]

    doc = ObservationProcessor(ScriptedPipeline(frames, results)).process(video).document

    assert_valid_result_document(doc.model_dump(mode="json"))
    pearls, fish = doc.readings
    assert pearls.item and pearls.item.value == "Pearls"
    assert pearls.price and pearls.price.value == 813 and not pearls.partial
    assert pearls.warnings == [], "the cut-off view doesn't vote, so nothing disagrees"
    assert fish.item and fish.item.value == "Fish" and fish.partial
    frame_ms = _only_place(fish).frame_ms
    assert frame_ms is not None and _pause_of(frame_ms, pauses) == 0


def test_incomplete_cut_off_cards_give_no_reading(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "incomplete.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)
    results = [
        _market("Boston", _without_price(_card("Pearls", 813, 108, partial=True)), _card("Agate", 1000, 100)),
        _market("Boston", _unrecognised(_card("Fish", 76, 109, partial=True))),
    ]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    assert _seen_in(processed, pauses) == {"Agate": [0]}
    assert processed.document.warnings == []


def test_an_incomplete_cut_off_card_is_still_a_place_of_a_rejected_reading(
    stills: dict[str, Image], tmp_path: Path
) -> None:
    video = tmp_path / "incomplete-again.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)
    results = [
        _market("Boston", _without_price(_card("Pearls", 813, 108, partial=True)), _card("Agate", 1000, 100)),
        _market("Boston", _rejected(_card("Pearls", 813, 108))),
    ]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    assert _places_in(processed, pauses) == {"Agate": [(0, True)], "Pearls": [(0, False), (1, True)]}


def test_rejected_readings_are_kept_but_exact_repeats_are_dropped(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "rejected.mp4"
    frames = [stills["boston_top"], stills["cape_town"], stills["popup"]]
    write_video(video, frames)

    def unknown(raw: str) -> MarketCard:
        card = _card("Pearls", 813, 108)
        card.item_raw, card.item_matched = raw, None
        return card

    results = [_market("Boston", unknown("Qwerty")), _market("Boston", unknown("Qwerty")), _market("Boston", unknown("Asdf"))]

    doc = ObservationProcessor(ScriptedPipeline(frames, results)).process(video).document

    assert_valid_result_document(doc.model_dump(mode="json"))
    assert [(r.item and r.item.raw, r.reason) for r in doc.readings] == [
        ("Qwerty", "item_unmatched"),
        ("Asdf", "item_unmatched"),
    ]


@pytest.mark.parametrize("misread_first", [True, False])
def test_a_rejected_reading_is_dropped_when_the_good_was_read_correctly_in_the_same_city(
    stills: dict[str, Image], tmp_path: Path, misread_first: bool
) -> None:
    video = tmp_path / "misread.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)
    results = [_market("Boston", _rejected(_card("Pearls", 818, 108))), _market("Boston", _card("Pearls", 813, 108))]

    processed = ObservationProcessor(
        ScriptedPipeline(frames, results if misread_first else results[::-1])
    ).process(video)

    # Its frame isn't kept for it.
    assert _places_in(processed, pauses) == {"Pearls": [(1 if misread_first else 0, True)]}
    (reading,) = processed.document.readings
    assert not reading.rejected and reading.price and reading.price.value == 813


def _unrecognised(card: MarketCard) -> MarketCard:
    return card.model_copy(update={"item_matched": None})


@pytest.mark.parametrize(
    ("misread", "reason"),
    [
        (_market("Cape Town", _rejected(_card("Pearls", 818, 108))), "implausible"),
        (_market("Boston", _unrecognised(_card("Pearls", 813, 108))), "item_unmatched"),
        (_market("Boston", _card("Pearls", 813, 108)).model_copy(update={"city_matched": None}), "city_unmatched"),
    ],
    ids=["another-city", "good-not-recognised", "city-not-recognised"],
)
def test_a_rejected_reading_is_kept_when_it_may_be_of_something_else(
    stills: dict[str, Image], tmp_path: Path, misread: ImageResult, reason: str
) -> None:
    video = tmp_path / "something-else.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)
    results = [misread, _market("Boston", _card("Pearls", 813, 108))]

    doc = ObservationProcessor(ScriptedPipeline(frames, results)).process(video).document

    assert_valid_result_document(doc.model_dump(mode="json"))
    assert [(r.reason, _pause_of(_only_place(r).frame_ms or 0, pauses)) for r in doc.readings] == [(reason, 0), (None, 1)]


def test_a_rejected_reading_has_a_place_where_its_good_was_recognised_again(
    stills: dict[str, Image], tmp_path: Path
) -> None:
    video = tmp_path / "rejected-again.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)
    pearls = _rejected(_card("Pearls", 818, 108))
    results = [_market("Boston", pearls, _card("Agate", 1000, 100)), _market("Boston", pearls, _card("Fish", 76, 109))]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    assert _places_in(processed, pauses) == {
        "Pearls": [(0, True), (1, False)], "Agate": [(0, True)], "Fish": [(1, True)]
    }  # fmt: skip


@pytest.mark.parametrize("bars", ["upright", "gradient-down", "gradient-across"])
def test_a_plain_picture_that_stands_still_is_read_once(bars: str, tmp_path: Path) -> None:
    # However far it is shifted, it fits itself.
    grey = np.linspace(30, 220, 2176 if bars == "gradient-down" else 1004)
    if bars == "upright":
        grey = np.where(np.arange(1004) // 50 % 2 == 0, 60.0, 180.0)
    plane = np.tile(grey[:, None], (1, 1004)) if bars == "gradient-down" else np.tile(grey, (2176, 1))
    picture = cast(Image, cv2.merge([plane.astype(np.uint8)] * 3))
    video = tmp_path / "plain.mp4"
    write_frames(video, [picture] * 40)
    scripted = ScriptedPipeline([picture], [_market("Boston")])

    ObservationProcessor(scripted).process(video)

    assert scripted.shown == [0]


@pytest.mark.parametrize("scroll_fps", [2, 10])
def test_a_frame_that_both_checks_find_counts_once(cities: ScrollingList, scroll_fps: float, tmp_path: Path) -> None:
    from uncharted_waters_ocr.video import select_frames

    video = tmp_path / "both.mp4"
    other = boston_list().scrolled(0)
    view = cv2.resize(other, (cities.screen.shape[1], cities.screen.shape[0]), interpolation=cv2.INTER_AREA)
    write_frames(video, [cast(Image, view)] * 13 + [cities.scrolled(at) for at in [0] * 8 + steadily(0, cities.end, 4)])

    selection = select_frames(video, VideoSettings(scroll_fps=scroll_fps))

    indexes = [frame.index for frame in selection.frames]
    assert indexes == sorted(set(indexes)) and selection.candidates == len(indexes)


def test_the_frame_cap_keeps_the_frames_that_differ_most(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "cap.mp4"
    # The two Boston views are close to each other; Cape Town is far from both.
    frames = [stills["boston_top"], stills["boston_down"], stills["cape_town"]]
    write_video(video, frames)
    scripted = ScriptedPipeline(frames, [_market("Boston"), _market("Boston"), _market("Cape Town")])

    doc = ObservationProcessor(scripted, VideoSettings(max_ocr_frames=2)).process(video).document

    assert len(scripted.shown) == 2 and 2 in scripted.shown, scripted.shown
    assert any("VIDEO_MAX_OCR_FRAMES" in w for w in doc.warnings), doc.warnings
    assert_valid_result_document(doc.model_dump(mode="json"))


def test_the_frame_cap_reads_as_many_frames_as_it_allows(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "back-and-forth.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    write_video(video, [frames[0], frames[1], frames[0], frames[1]])
    scripted = ScriptedPipeline(frames, [_market("Boston"), _market("Cape Town")])

    doc = ObservationProcessor(scripted, VideoSettings(max_ocr_frames=3)).process(video).document

    assert len(scripted.shown) == 3, scripted.shown
    assert_valid_result_document(doc.model_dump(mode="json"))


def test_frame_warnings_say_when_they_happened(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "unknown.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    pauses = write_video(video, frames)
    unknown = ImageResult(file="", engine="scripted", warnings=["screen not recognised"])

    doc = ObservationProcessor(ScriptedPipeline(frames, [_market("Boston"), unknown])).process(video).document

    assert_valid_result_document(doc.model_dump(mode="json"))
    assert doc.screens == ["purchase", "unknown"]
    (warning,) = doc.warnings
    seconds = float(warning.split(" s:")[0])
    assert _pause_of(round(seconds * 1000), pauses) == 1 and "screen not recognised" in warning


@pytest.mark.parametrize(
    ("languages", "expected"), [([None, "en"], "en"), (["en", None], "en"), ([None, None], None)]
)
def test_a_video_has_the_language_of_its_frames_with_a_known_screen(
    languages: list[str | None], expected: str | None, stills: dict[str, Image], tmp_path: Path
) -> None:
    video = tmp_path / "language.mp4"
    frames = [stills["boston_top"], stills["boston_down"]]
    write_video(video, frames)
    results = [
        ImageResult(file="", engine="scripted", screen="unknown" if language is None else "purchase", language=language)
        for language in languages
    ]

    doc = ObservationProcessor(ScriptedPipeline(frames, results)).process(video).document.model_dump(mode="json")

    assert_valid_result_document(doc)
    assert doc["language"] == expected


def test_a_video_without_still_moments_or_scrolling_has_no_readings(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "moving.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    write_video(video, frames, still_seconds=0.125, change_seconds=1.0)
    scripted = ScriptedPipeline(frames, [_market("Boston"), _market("Cape Town")])

    doc = ObservationProcessor(scripted).process(video).document.model_dump(mode="json")

    assert scripted.shown == []
    assert_valid_result_document(doc)
    assert doc["readings"] == []
    (warning,) = doc["warnings"]
    assert "no frame to read" in warning


# --- the pictures of the frames -------------------------------------------------------


def _decoded(picture: bytes) -> Image:
    assert picture.startswith(b"\xff\xd8\xff"), "not a JPEG"
    image = cv2.imdecode(np.frombuffer(picture, dtype=np.uint8), cv2.IMREAD_COLOR)
    assert image is not None
    return cast(Image, image)


def test_only_the_kept_frames_have_a_picture(stills: dict[str, Image], tmp_path: Path) -> None:
    video = tmp_path / "pictures.mp4"
    frames = [stills["boston_top"], stills["cape_town"], stills["popup"], stills["boston_down"]]
    pauses = write_video(video, frames)
    unknown = _card("Pearls", 813, 108)
    unknown.item_raw, unknown.item_matched = "Qwerty", None
    results = [
        _market("Boston", _card("Pearls", 813, 108, confidence=0.5)),  # the second frame is surer of it, but shows the same
        _market("Boston", _card("Pearls", 813, 108, confidence=0.9)),
        _market("Boston"),
        _market("Boston", unknown),
    ]

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    pearls, rejected = processed.document.readings
    assert rejected.rejected and not pearls.rejected
    assert list(processed.pictures) == [_only_place(pearls).frame_ms, _only_place(rejected).frame_ms]
    for ms, picture in processed.pictures.items():
        still, distance = nearest_still(_decoded(picture), frames)
        assert still == _pause_of(ms, pauses) and distance < 5
    assert [_pause_of(ms, pauses) for ms in processed.pictures] == [0, 3]


@pytest.mark.parametrize(
    ("recorded", "pictured"),
    [
        ((1080, 2340), (720, 1560)),
        ((2340, 1080), (1560, 720)),
        ((888, 1920), (720, 1557)),
        ((720, 1560), (720, 1560)),
        ((486, 1080), (486, 1080)),
    ],
    ids=lambda size: "x".join(map(str, size)),
)
def test_a_picture_is_at_most_720_pixels_on_its_shorter_side(
    stills: dict[str, Image], tmp_path: Path, recorded: tuple[int, int], pictured: tuple[int, int]
) -> None:
    video = tmp_path / "size.mp4"
    frame = cast(Image, cv2.resize(stills["boston_top"], recorded, interpolation=cv2.INTER_AREA))
    write_video(video, [frame])
    scripted = ScriptedPipeline([frame], [_market("Boston", _card("Pearls", 813, 108))])

    processed = ObservationProcessor(scripted).process(video)

    (picture,) = processed.pictures.values()
    height, width = _decoded(picture).shape[:2]
    assert (width, height) == pictured
    assert scripted.sizes == [recorded], "the OCR reads the full-size frame"


MAGENTA = (255, 0, 255)
"""A colour that none of the stills has."""


def _magenta_box(picture: Image) -> BBox:
    """Where the magenta block is in ``picture``."""
    blue, green, red = (picture[:, :, channel].astype(int) for channel in range(3))
    rows, columns = np.nonzero((blue > 150) & (red > 150) & (green < 100))
    x, y = int(columns.min()), int(rows.min())
    return (x, y, int(columns.max()) + 1 - x, int(rows.max()) + 1 - y)


@pytest.mark.parametrize(
    ("recorded", "card"),
    [
        ((1080, 2340), (30, 764, 501, 213)),
        ((2340, 1080), (1300, 400, 501, 213)),
        ((888, 1920), (387, 1707, 501, 213)),  # in the corner, and the picture's height is rounded
        ((486, 1080), (20, 400, 220, 90)),
    ],
    ids=["upright", "sideways", "in-the-corner", "not-made-smaller"],
)
def test_the_box_of_a_reading_lies_on_its_card_in_the_picture(
    stills: dict[str, Image], tmp_path: Path, recorded: tuple[int, int], card: BBox
) -> None:
    video = tmp_path / "box.mp4"
    frame = cast(Image, cv2.resize(stills["boston_top"], recorded, interpolation=cv2.INTER_AREA))
    x, y, w, h = card
    frame[y : y + h, x : x + w] = MAGENTA
    write_video(video, [frame])
    scripted = ScriptedPipeline([frame], [_market("Boston", _card("Pearls", 813, 108, bbox=card))])

    processed = ObservationProcessor(scripted).process(video)

    assert_valid_result_document(processed.document.model_dump(mode="json"))
    (reading,) = processed.document.readings
    place = _only_place(reading)
    assert place.frame_ms is not None
    picture = _decoded(processed.pictures[place.frame_ms])
    box = place.bbox
    # The compression blurs the edges a little.
    assert box == pytest.approx(_magenta_box(picture), abs=2)
    height, width = picture.shape[:2]
    assert box[0] + box[2] <= width and box[1] + box[3] <= height
    if recorded == (width, height):
        assert box == card


def test_a_picture_that_cannot_be_made_costs_no_readings(
    stills: dict[str, Image], tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    video = tmp_path / "unpictured.mp4"
    frames = [stills["boston_top"], stills["cape_town"]]
    write_video(video, frames)
    results = [_market("Boston", _card("Pearls", 813, 108)), _market("Cape Town", _card("Fish", 76, 109))]
    encode, calls = cv2.imencode, 0

    def fails_once(*args: Any) -> Any:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise cv2.error("out of memory")
        return encode(*args)

    monkeypatch.setattr(cv2, "imencode", fails_once)

    processed = ObservationProcessor(ScriptedPipeline(frames, results)).process(video)

    pearls, fish = processed.document.readings
    assert list(processed.pictures) == [_only_place(fish).frame_ms]
    (warning,) = [record for record in caplog.records if record.levelname == "WARNING"]
    assert vars(warning)["frame_ms"] == _only_place(pearls).frame_ms
    assert processed.document.warnings == []


def test_a_screenshot_has_no_pictures(stills: dict[str, Image]) -> None:
    class Screenshot(ScriptedPipeline):
        def process(self, source: Path | Image, name: str | None = None) -> ImageResult:
            assert isinstance(source, Path)
            return super().process(read_image(source), name)

    frames = [stills["boston_top"]]
    card = _card("Pearls", 813, 108, bbox=(30, 764, 501, 213))
    processed = ObservationProcessor(Screenshot(frames, [_market("Boston", card)])).process(BOSTON_TOP)

    assert processed.pictures == {}
    (reading,) = processed.document.readings
    assert _only_place(reading).bbox == (30, 764, 501, 213), "in the pixels of the screenshot, which is shown itself"


@pytest.mark.parametrize("suffix", [".mp4", ".mov", ".MOV"])
def test_an_undecodable_video_raises(suffix: str, tmp_path: Path) -> None:
    broken = tmp_path / f"broken{suffix}"
    broken.write_bytes(b"\x00\x00\x00\x18ftypmp42" + bytes(200))
    scripted = ScriptedPipeline([], [])

    with pytest.raises(ProcessingError, match=f"broken{suffix}"):
        ObservationProcessor(scripted).process(broken)


@pytest.mark.parametrize(
    ("variable", "value"),
    [
        ("VIDEO_SAMPLE_FPS", "0"),
        ("VIDEO_SAMPLE_FPS", "fast"),
        ("VIDEO_SAMPLE_FPS", "inf"),
        ("VIDEO_SAMPLE_FPS", "nan"),
        ("VIDEO_SAMPLE_FPS", "61"),
        ("VIDEO_SCROLL_FPS", "0"),
        ("VIDEO_SCROLL_FPS", "-1"),
        ("VIDEO_SCROLL_FPS", "fast"),
        ("VIDEO_SCROLL_FPS", "nan"),
        ("VIDEO_SCROLL_FPS", "60.5"),
        ("VIDEO_MAX_OCR_FRAMES", "0"),
        ("VIDEO_MAX_OCR_FRAMES", "2.5"),
    ],
)
def test_invalid_video_settings_are_refused(variable: str, value: str, monkeypatch: pytest.MonkeyPatch) -> None:
    from uncharted_waters_ocr.video import video_settings_from_environment

    monkeypatch.setenv(variable, value)

    with pytest.raises(ValueError, match=variable):
        video_settings_from_environment()


def test_video_settings_default_to_the_spec(monkeypatch: pytest.MonkeyPatch) -> None:
    from uncharted_waters_ocr.video import video_settings_from_environment

    monkeypatch.delenv("VIDEO_SAMPLE_FPS", raising=False)
    monkeypatch.delenv("VIDEO_SCROLL_FPS", raising=False)
    monkeypatch.delenv("VIDEO_MAX_OCR_FRAMES", raising=False)

    assert video_settings_from_environment() == VideoSettings(sample_fps=4, scroll_fps=10, max_ocr_frames=300)


def test_video_settings_can_be_set(monkeypatch: pytest.MonkeyPatch) -> None:
    from uncharted_waters_ocr.video import video_settings_from_environment

    monkeypatch.setenv("VIDEO_SAMPLE_FPS", "2.5")
    monkeypatch.setenv("VIDEO_SCROLL_FPS", "60")
    monkeypatch.setenv("VIDEO_MAX_OCR_FRAMES", "40")

    assert video_settings_from_environment() == VideoSettings(sample_fps=2.5, scroll_fps=60, max_ocr_frames=40)
