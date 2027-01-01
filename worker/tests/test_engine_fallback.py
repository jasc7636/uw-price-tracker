"""Seam 2, engine fallback: a patch the first engine can't be trusted on is read again with the second.

The first engine is ``tessdata_fast``, wrapped so that tests can spoil what it reads in one
kind of patch; the fallback engine is ``tessdata_fast`` too, under another name, so that what
it reads is real and its reads can be counted. Every document is checked against the shared
result-document schema (Seam 3).
"""

import json
from collections.abc import Callable, Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any, Literal

import numpy as np
import pytest

from conftest import GROUND_TRUTH, IMGS, assert_valid_result_document, requires_engine
from videos import read_image, write_video

from uncharted_waters_ocr.observation import ObservationProcessor
from uncharted_waters_ocr.ocr import Image, OcrEngine, TextLine, build_engine
from uncharted_waters_ocr.pipeline import Pipeline
from uncharted_waters_ocr.rules import default_rules
from uncharted_waters_ocr.screens.market import STOCK_ALLOWLIST
from uncharted_waters_ocr.video import ChosenFrame, read_frames

pytestmark = requires_engine("tessdata_fast")

PURCHASE = IMGS / "Screenshot_20250403-212831.png"
"""Boston, Purchase tab: 12 uncut cards, some sold out."""

FIRST, FALLBACK = "tessdata_fast", "fake-fallback"

Patch = Literal["city", "stock", "text"]
"""What an engine is asked to read: a city name (title plate or popup row), a stock strip,
or a block of text (a market card's text area or a popup goods cell)."""

type LineChange = Callable[[TextLine | None], TextLine | None]
type BlockChange = Callable[[list[TextLine]], list[TextLine]]


def _unchanged[T](read: T) -> T:
    return read


class Tampered:
    """Wraps an engine: records every patch it reads, and changes what it reads in one kind of patch.

    The screen classifier's reads (title bar, buttons) are changed by ``label`` and counted in
    ``labels``. They aren't among the ``reads``.
    """

    def __init__(
        self,
        engine: OcrEngine,
        name: str,
        patch: Patch | None = None,
        line: LineChange = _unchanged,
        block: BlockChange = _unchanged,
        label: LineChange = _unchanged,
    ) -> None:
        self._engine, self.name, self._patch = engine, name, patch
        self._line, self._block, self._label = line, block, label
        self.labels = 0
        self.reads: list[tuple[Patch, Image]] = []

    def read_block(self, image: Image) -> list[TextLine]:
        self.reads.append(("text", image))
        lines = self._engine.read_block(image)
        return self._block(lines) if self._patch == "text" else lines

    def read_line(self, image: Image, allowlist: str | None = None, white_text: bool = False) -> TextLine | None:
        line = self._engine.read_line(image, allowlist, white_text)
        patches: dict[str | None, Patch] = {default_rules().city_characters: "city", STOCK_ALLOWLIST: "stock"}
        patch = patches.get(allowlist)
        if patch is None:
            self.labels += 1
            return self._label(line)
        self.reads.append((patch, image))
        return self._line(line) if self._patch == patch else line

    def images(self, patch: Patch) -> list[Image]:
        return [image for kind, image in self.reads if kind == patch]


@pytest.fixture(scope="module")
def tessdata_fast() -> Iterator[OcrEngine]:
    yield build_engine("tessdata_fast")


def process(first: Tampered, fallback: Tampered, image: Path, **options: Any) -> dict[str, Any]:
    document = ObservationProcessor(Pipeline(first, fallback=fallback, **options)).process(image).document
    data: dict[str, Any] = document.model_dump(mode="json")
    assert_valid_result_document(data)
    return data


def same_images(actual: list[Image], expected: list[Image]) -> bool:
    return len(actual) == len(expected) and all(np.array_equal(a, e) for a, e in zip(actual, expected, strict=True))


_untampered: dict[Path, Tampered] = {}


def untampered_fallback(tessdata_fast: OcrEngine, image: Path) -> Tampered:
    """The fallback engine after processing ``image`` with nothing spoilt: what falls back anyway."""
    if image not in _untampered:
        _untampered[image] = Tampered(tessdata_fast, FALLBACK)
        process(Tampered(tessdata_fast, FIRST), _untampered[image], image)
    return _untampered[image]


def assert_read_again_only(
    tessdata_fast: OcrEngine, image: Path, fallback: Tampered, patch: Patch, spoilt: list[Image]
) -> None:
    """The fallback read the ``spoilt`` patches of kind ``patch``, and every other kind as often as
    it does when nothing is spoilt."""
    assert same_images(fallback.images(patch), spoilt)
    untampered = untampered_fallback(tessdata_fast, image)
    for other in ("city", "stock", "text"):
        if other != patch:
            assert len(fallback.images(other)) == len(untampered.images(other)), other


def test_stock_strip_with_no_text_read_is_read_again_by_the_fallback(tessdata_fast: OcrEngine) -> None:
    first = Tampered(tessdata_fast, FIRST, "stock", line=lambda _: None)
    fallback = Tampered(tessdata_fast, FALLBACK)

    doc = process(first, fallback, PURCHASE)

    assert_read_again_only(tessdata_fast, PURCHASE, fallback, "stock", first.images("stock"))
    read = [r["stock"] for r in doc["readings"] if r["stock"] is not None and r["stock"]["raw"] is not None]
    assert len(read) == len(first.images("stock"))
    assert {stock["engine"] for stock in read} == {FALLBACK}
    assert [stock["value"] for stock in read][:2] == [7598, 45812]


def misread(text: str, confidence: float = 0.99) -> LineChange:
    """Reads ``text`` with ``confidence`` wherever the engine read something."""
    return lambda line: None if line is None else TextLine(text, line.box, confidence)


def test_title_plate_read_that_names_no_city_is_read_again_and_the_misread_is_a_warning(
    tessdata_fast: OcrEngine,
) -> None:
    first = Tampered(tessdata_fast, FIRST, "city", line=misread("Xqzvwk"))
    fallback = Tampered(tessdata_fast, FALLBACK)

    doc = process(first, fallback, PURCHASE)

    assert len(first.images("city")) == 1
    assert_read_again_only(tessdata_fast, PURCHASE, fallback, "city", first.images("city"))
    assert doc["cities"] == ["Boston"]
    assert doc["readings"]
    for reading in doc["readings"]:
        city = reading["city"]
        assert (city["value"], city["raw"], city["engine"]) == ("Boston", "Boston", FALLBACK)
        assert any("Xqzvwk" in warning and FIRST in warning for warning in reading["warnings"]), reading["warnings"]


def test_title_plate_that_neither_engine_can_read_is_read_in_a_wider_strip(tessdata_fast: OcrEngine) -> None:
    first = Tampered(tessdata_fast, FIRST, "city", line=misread("Bo"))
    fallback = Tampered(tessdata_fast, FALLBACK, "city", line=misread("Bo"))

    doc = process(first, fallback, PURCHASE)

    assert len(fallback.images("city")) == 1
    untampered = untampered_fallback(tessdata_fast, PURCHASE)
    assert len(fallback.images("text")) == len(untampered.images("text")) + 1
    assert doc["cities"] == ["Boston"]
    assert doc["readings"] and not any(reading["rejected"] for reading in doc["readings"])
    assert {reading["city"]["engine"] for reading in doc["readings"]} == {FALLBACK}


def test_wider_strip_without_a_city_changes_nothing(tessdata_fast: OcrEngine) -> None:
    def without_city(lines: list[TextLine]) -> list[TextLine]:
        return [replace(line, text="Our offers") if "Boston" in line.text else line for line in lines]

    first = Tampered(tessdata_fast, FIRST, "city", line=misread("Bo", 0.9))
    misreading = Tampered(tessdata_fast, FALLBACK, "city", line=misread("Xq", 0.2))
    fallback = Tampered(misreading, FALLBACK, "text", block=without_city)

    doc = process(first, fallback, PURCHASE)

    assert doc["cities"] == []
    for reading in doc["readings"]:
        assert reading["reason"] == "city_unmatched"
        assert (reading["city"]["value"], reading["city"]["raw"], reading["city"]["engine"]) == (None, "Bo", FIRST)


SELL = IMGS / "Screenshot_20251103-174706.png"
"""Cape Town, Sell tab: 12 uncut cards that tessdata_fast reads with confidence."""


def price_line(text: str) -> BlockChange:
    """Reads ``text`` for a card's price line."""
    return lambda lines: [TextLine(text, line.box, 0.99) if "Price" in line.text else line for line in lines]


def test_card_read_that_fails_validation_is_read_again(tessdata_fast: OcrEngine) -> None:
    first = Tampered(tessdata_fast, FIRST, "text", block=price_line("Price 1030 (999%)"))
    fallback = Tampered(tessdata_fast, FALLBACK)

    doc = process(first, fallback, SELL)

    assert len(untampered_fallback(tessdata_fast, SELL).images("text")) < len(first.images("text")) == 12
    assert_read_again_only(tessdata_fast, SELL, fallback, "text", first.images("text"))
    assert len(doc["readings"]) == 12
    for reading in doc["readings"]:
        assert not reading["rejected"], reading
        assert {reading[field]["engine"] for field in ("item", "price", "price_pct")} == {FALLBACK}
        assert reading["price_pct"]["value"] != 999
        assert any("999%" in warning and FIRST in warning for warning in reading["warnings"]), reading["warnings"]


LOST_TITLES = {945: "Basrah", 1005: "Basrah", 1635: "Basrah", 1672: "Basrah", 3000: "Calicut"}
"""The frames of the real recording in which the title's letters aren't found, or only some of them."""


@requires_engine("rapidocr")
def test_cities_whose_letters_are_too_dim_to_be_found_are_read() -> None:
    pipeline = Pipeline(build_engine("tessdata_fast"), fallback=build_engine("rapidocr"), min_confidence=0.5)
    chosen = [ChosenFrame(index, ms=0) for index in LOST_TITLES]

    results = [pipeline.process(frame) for _, frame in read_frames(IMGS / "screencapture_after_reset.mp4", chosen)]

    assert [result.city_matched for result in results] == list(LOST_TITLES.values())
    assert {result.city_engine for result in results} == {"rapidocr"}
    assert not [warning for result in results for warning in result.warnings if "city" in warning]


POPUP = IMGS / "snapshot_101.jpg"
"""Products Info: five uncut city rows with five goods cells (two priced), and Jamaica's
cut-off row with one more cell last."""


@pytest.mark.parametrize("title", [lambda _: None, misread("Qwerty")], ids=["nothing", "no known title"])
def test_title_bar_without_a_known_title_is_read_again(tessdata_fast: OcrEngine, title: LineChange) -> None:
    fallback = Tampered(tessdata_fast, FALLBACK)
    untouched = process(Tampered(tessdata_fast, FIRST), fallback, POPUP)
    assert fallback.labels == 0, "a title that the first engine reads isn't read again"

    doc = process(Tampered(tessdata_fast, FIRST, label=title), fallback, POPUP)

    assert fallback.labels == 1
    assert doc["screens"] == ["products_info"]
    assert doc["readings"] == untouched["readings"] != []


def test_title_bar_in_which_neither_engine_reads_a_known_title_is_rejected(tessdata_fast: OcrEngine) -> None:
    first = Tampered(tessdata_fast, FIRST, label=misread("Buy Goods"))

    doc = process(first, Tampered(tessdata_fast, FALLBACK, label=misread("Buy Goodz")), POPUP)

    assert (doc["screens"], doc["readings"]) == (["unknown"], [])
    assert any("'Buy Goods'" in warning and "'Buy Goodz'" in warning for warning in doc["warnings"]), doc["warnings"]


def with_confidence(confidence: float) -> BlockChange:
    return lambda lines: [TextLine(line.text, line.box, confidence) for line in lines]


def test_goods_cells_read_with_low_confidence_are_read_again_unless_cut_off(tessdata_fast: OcrEngine) -> None:
    first = Tampered(tessdata_fast, FIRST, "text", block=with_confidence(0.3))
    fallback = Tampered(tessdata_fast, FALLBACK)

    doc = process(first, fallback, POPUP)

    assert len(first.images("text")) == 6
    assert_read_again_only(tessdata_fast, POPUP, fallback, "text", first.images("text")[:5])
    readings = doc["readings"]
    priced = [(r["item"]["value"], r["price"]["value"], r["item"]["engine"], r["price"]["engine"]) for r in readings]
    assert priced == [("Leather", 214, FALLBACK, FALLBACK), ("Meat", 96, FALLBACK, FALLBACK)]


CUT_OFF = IMGS / "Screenshot_20250403-214939.png"
"""Boston, Purchase tab: 14 cards, the first two and the last two cut off; the first two
still show their stock strip."""


def card_patches(first: Tampered) -> list[list[tuple[Patch, Image]]]:
    """The first engine's reads per market card: its text area, then its stock strip, if read."""
    cards: list[list[tuple[Patch, Image]]] = []
    for kind, image in first.reads:
        if kind == "text":
            cards.append([])
        if kind != "city":
            cards[-1].append((kind, image))
    return cards


def test_patches_of_cut_off_cards_are_never_read_again(tessdata_fast: OcrEngine) -> None:
    first = Tampered(tessdata_fast, FIRST, "text", block=with_confidence(0.3))
    first_stock = Tampered(first, FIRST, "stock", line=lambda _: None)
    fallback = Tampered(tessdata_fast, FALLBACK)

    process(first_stock, fallback, CUT_OFF)

    truth = json.loads((GROUND_TRUTH / f"{CUT_OFF.stem}.json").read_text("utf-8"))
    partial = [card["partial"] for card in truth["cards"]]
    cards = card_patches(first)
    assert len(cards) == len(partial) == 14
    cut_off = [patch for card, cut in zip(cards, partial, strict=True) if cut for patch in card]
    cut_off_stock = [patch for patch in cut_off if patch[0] == "stock"]
    assert len(cut_off_stock) == 2, "the test needs cut-off cards that show their stock"
    uncut = [patch for card, cut in zip(cards, partial, strict=True) if not cut for patch in card]
    assert same_images(fallback.images("text"), [image for kind, image in uncut if kind == "text"])
    assert same_images(fallback.images("stock"), [image for kind, image in uncut if kind == "stock"])


def test_patches_of_a_recording_are_read_again_in_the_frame_they_are_from(
    tessdata_fast: OcrEngine, tmp_path: Path
) -> None:
    video = tmp_path / "recording.mp4"
    write_video(video, [read_image(image) for image in (PURCHASE, SELL)])
    untouched = process(Tampered(tessdata_fast, FIRST), Tampered(tessdata_fast, FALLBACK), video)
    first = Tampered(tessdata_fast, FIRST, "text", block=lambda _: [])
    fallback = Tampered(tessdata_fast, FALLBACK)

    doc = process(first, fallback, video)

    assert len(first.images("text")) == 12 + 12
    assert same_images(fallback.images("text"), first.images("text"))
    values = [
        [[r["city"] and r["city"]["value"], r["item"]["value"], r["price"]["value"], r["price_pct"]["value"], r["stock"]]
         for r in d["readings"] if not r["rejected"]]
        for d in (doc, untouched)
    ]  # fmt: skip
    assert values[0] == values[1] != []
    assert {r["item"]["engine"] for r in doc["readings"]} == {FALLBACK}


def read_stocks(doc: dict[str, Any]) -> list[dict[str, Any]]:
    """The stock of every reading whose stock strip was read."""
    return [r["stock"] for r in doc["readings"] if r["stock"] is not None and r["stock"]["raw"] is not None]


def test_when_both_reads_validate_the_more_confident_is_kept_and_the_other_is_a_warning(
    tessdata_fast: OcrEngine,
) -> None:
    first = Tampered(tessdata_fast, FIRST, "stock", line=misread("598", 0.4))
    fallback = Tampered(tessdata_fast, FALLBACK, "stock", line=misread("1234", 0.3))

    doc = process(first, fallback, PURCHASE)

    stocks = read_stocks(doc)
    assert stocks and all((s["value"], s["raw"], s["engine"]) == (598, "598", FIRST) for s in stocks)
    for reading in doc["readings"]:
        if reading["stock"] in stocks:
            assert any("'1234'" in warning and FALLBACK in warning for warning in reading["warnings"])


def test_when_neither_read_validates_the_more_confident_is_kept(tessdata_fast: OcrEngine) -> None:
    first = Tampered(tessdata_fast, FIRST, "stock", line=misread("123456", 0.3))
    fallback = Tampered(tessdata_fast, FALLBACK, "stock", line=misread("1234567", 0.4))

    doc = process(first, fallback, PURCHASE)

    stocks = read_stocks(doc)
    assert stocks and all((s["value"], s["raw"], s["engine"]) == (None, "1234567", FALLBACK) for s in stocks)


def test_a_read_that_validates_beats_a_more_confident_one_that_does_not(tessdata_fast: OcrEngine) -> None:
    first = Tampered(tessdata_fast, FIRST, "stock", line=misread("0", 0.99))
    fallback = Tampered(tessdata_fast, FALLBACK, "stock", line=misread("598", 0.2))

    doc = process(first, fallback, PURCHASE)

    stocks = read_stocks(doc)
    assert stocks and all((s["value"], s["engine"]) == (598, FALLBACK) for s in stocks)


@pytest.mark.parametrize(
    ("setting", "confidence", "read_again"),
    [
        pytest.param(None, 0.49, True, id="default 0.5, below"),
        pytest.param(None, 0.5, False, id="default 0.5, at it"),
        pytest.param("0.80", 0.6, True, id="0.80, below"),
        pytest.param("0.6", 0.6, False, id="0.6, at it"),
        pytest.param("0.3", 0.4, False, id="0.3, above"),
    ],
)
def test_the_minimum_confidence_comes_from_the_environment(
    tessdata_fast: OcrEngine, monkeypatch: pytest.MonkeyPatch, setting: str | None, confidence: float, read_again: bool
) -> None:
    if setting is None:
        monkeypatch.delenv("OCR_FALLBACK_MIN_CONFIDENCE", raising=False)
    else:
        monkeypatch.setenv("OCR_FALLBACK_MIN_CONFIDENCE", setting)
    first = Tampered(tessdata_fast, FIRST, "stock", line=misread("598", confidence))
    fallback = Tampered(tessdata_fast, FALLBACK)

    process(first, fallback, PURCHASE)

    assert len(fallback.images("stock")) == (len(first.images("stock")) if read_again else 0)


@pytest.mark.parametrize("setting", ["high", "1.5", "-0.1", "nan"])
def test_a_minimum_confidence_that_is_not_from_0_to_1_is_refused(
    tessdata_fast: OcrEngine, monkeypatch: pytest.MonkeyPatch, setting: str
) -> None:
    monkeypatch.setenv("OCR_FALLBACK_MIN_CONFIDENCE", setting)

    with pytest.raises(ValueError, match="OCR_FALLBACK_MIN_CONFIDENCE"):
        Pipeline(tessdata_fast, fallback=tessdata_fast)


def weight_line(text: str) -> BlockChange:
    """Reads ``text`` for a card's weight line."""
    return lambda lines: [TextLine(text, line.box, 0.99) if "eight" in line.text else line for line in lines]


def test_card_whose_weight_is_not_its_goods_weight_is_read_again(tessdata_fast: OcrEngine) -> None:
    # A confident read whose name and weight don't belong together: one of them is misread.
    first = Tampered(tessdata_fast, FIRST, "text", block=weight_line("Weight 999"))
    fallback = Tampered(tessdata_fast, FALLBACK)

    doc = process(first, fallback, SELL)

    assert_read_again_only(tessdata_fast, SELL, fallback, "text", first.images("text"))
    for reading in doc["readings"]:
        assert not reading["rejected"], reading
        assert reading["item"]["engine"] == FALLBACK
        assert any("999" in warning and FIRST in warning for warning in reading["warnings"]), reading["warnings"]


def line_confidences(name: float, price: float, weight: float) -> BlockChange:
    """Reads a card's price line with ``price``, its weight line with ``weight``, every other line
    (the name) with ``name`` confidence."""

    def confidence(line: TextLine) -> float:
        return price if "Price" in line.text else weight if "eight" in line.text else name

    return lambda lines: [TextLine(line.text, line.box, confidence(line)) for line in lines]


@pytest.mark.parametrize(
    ("name", "price", "weight", "read_again"),
    [
        pytest.param(0.5, 0.99, 0.99, False, id="unsure name, sure weight"),
        pytest.param(0.99, 0.99, 0.5, False, id="sure name, unsure weight"),
        pytest.param(0.5, 0.99, 0.5, True, id="unsure name and weight"),
        pytest.param(0.99, 0.5, 0.99, True, id="unsure price"),
        pytest.param(0.79, 0.99, 0.79, True, id="name and weight just below the minimum"),
        pytest.param(0.80, 0.80, 0.5, False, id="name and price at the minimum"),
    ],
)
def test_card_confidence_is_the_price_lines_or_the_better_of_name_and_weight(
    tessdata_fast: OcrEngine, name: float, price: float, weight: float, read_again: bool
) -> None:
    # The name and the weight vouch for each other: the weight is checked against the named good's.
    first = Tampered(tessdata_fast, FIRST, "text", block=line_confidences(name, price, weight))
    fallback = Tampered(tessdata_fast, FALLBACK)

    process(first, fallback, SELL, min_confidence=0.80)

    assert len(first.images("text")) == 12
    assert len(fallback.images("text")) == (12 if read_again else 0)


def cut_names(visible: int) -> BlockChange:
    """Reads only the first ``visible`` letters of the name, as where the game cuts it off."""
    return lambda lines: [
        TextLine(f"{line.text[:visible]}…", line.box, 0.99) if i == 0 else line for i, line in enumerate(lines)
    ]


@pytest.mark.parametrize("image", [SELL, POPUP], ids=["market", "products info"])
def test_cut_off_names_that_are_matched_are_not_read_again(tessdata_fast: OcrEngine, image: Path) -> None:
    def goods(doc: dict[str, Any]) -> list[tuple[str, int, int]]:
        return [(r["item"]["value"], r["price"]["value"], r["price_pct"]["value"]) for r in doc["readings"]]

    full = process(Tampered(tessdata_fast, FIRST), Tampered(tessdata_fast, FALLBACK), image)
    first = Tampered(tessdata_fast, FIRST, "text", block=cut_names(4))
    fallback = Tampered(tessdata_fast, FALLBACK)

    doc = process(first, fallback, image)

    assert fallback.images("text") == []
    assert goods(doc) == goods(full) != []
    for reading in doc["readings"]:
        assert not reading["rejected"], reading
        assert reading["item"]["raw"].endswith("…")


@pytest.mark.parametrize("image", [SELL, POPUP], ids=["market", "products info"])
def test_cut_off_name_that_fits_several_goods_is_rejected_with_its_raw_text(
    tessdata_fast: OcrEngine, image: Path
) -> None:
    def ambiguous(lines: list[TextLine]) -> list[TextLine]:
        return [TextLine("Pea…", line.box, 0.99) if i == 0 else line for i, line in enumerate(lines)]

    first = Tampered(tessdata_fast, FIRST, "text", block=ambiguous)

    doc = process(first, Tampered(tessdata_fast, FALLBACK, "text", block=ambiguous), image)

    assert doc["readings"]
    for reading in doc["readings"]:
        assert (reading["rejected"], reading["reason"]) == (True, "item_unmatched")
        assert (reading["item"]["value"], reading["item"]["raw"]) == (None, "Pea…")
        assert reading["price"]["value"] is not None
