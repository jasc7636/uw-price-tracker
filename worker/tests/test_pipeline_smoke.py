"""Seam A: every test image goes through a Pipeline built once per installed engine."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any, cast, get_args

import cv2
import numpy as np
import pytest

from conftest import ENGINE_PARAMS, GROUND_TRUTH, IMGS, bundled_rules_data, write_rules

from uncharted_waters_ocr.debug import DebugSink
from uncharted_waters_ocr.models import MARKET_SCREENS, ImageResult, MarketCard, PricedGood, Screen
from uncharted_waters_ocr.ocr import Box, Image, OcrEngine, TextLine, build_engine
from uncharted_waters_ocr.pipeline import Pipeline
from uncharted_waters_ocr.screens.market import STOCK_ALLOWLIST
from uncharted_waters_ocr.rules import default_rules, load_rules
from uncharted_waters_ocr.video import ChosenFrame, read_frames

TEST_IMAGES = sorted(p for p in IMGS.iterdir() if p.suffix.lower() in {".png", ".jpg", ".jpeg"})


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


def resized(image: Image, width: int, interpolation: int = cv2.INTER_AREA) -> Image:
    """``image`` scaled to ``width`` pixels."""
    scale = width / image.shape[1]
    return cast(Image, cv2.resize(image, None, fx=scale, fy=scale, interpolation=interpolation))


class FixedTextEngine:
    """An engine that reads the same text everywhere; by default a wrong one."""

    name = "fixed-text"

    def __init__(self, text: str = "Qwerty") -> None:
        self._text = text

    def read_block(self, image: Image) -> list[TextLine]:
        line = self.read_line(image)
        return [line] if line else []

    def read_line(self, image: Image, allowlist: str | None = None, white_text: bool = False) -> TextLine | None:
        height, width = image.shape[:2]
        return TextLine(self._text, Box(0, 0, width, height), 0.5)


@pytest.fixture(scope="module", params=ENGINE_PARAMS)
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


@pytest.mark.parametrize("image", ["Screenshot_20250403-212831.png", "snapshot_101.jpg"])
def test_decoded_image_is_processed_like_the_same_image_from_its_file(pipeline: Pipeline, image: str) -> None:
    decoded = read_image(IMGS / image)
    assert decoded is not None

    from_file = pipeline.process(IMGS / image)
    from_memory = pipeline.process(decoded, name=image)

    assert from_memory.file == image
    assert from_memory.errors == []
    assert from_memory.model_dump(exclude={"file", "timings"}) == from_file.model_dump(exclude={"file", "timings"})
    assert from_memory.timings.load == 0 and from_memory.timings.total > 0


def _shifted(result: ImageResult, dx: int, dy: int) -> dict[str, Any]:
    """``result`` without file and timings, every box moved by (dx, dy)."""
    moved = result.model_copy(deep=True)
    targets: list[MarketCard | PricedGood] = [*moved.cards, *(good for row in moved.city_rows for good in row.goods)]
    for target in targets:
        if target.bbox is not None:
            x, y, w, h = target.bbox
            target.bbox = (x + dx, y + dy, w, h)
    return moved.model_dump(exclude={"file", "timings"})


@pytest.mark.parametrize("image", ["Screenshot_20250403-212831.png", "snapshot_101.jpg"])
def test_black_bars_around_the_screen_are_ignored(pipeline: Pipeline, image: str) -> None:
    # Screen recordings and scaled screenshots come letterboxed or pillarboxed, the bars
    # near black with compression noise.
    screen = read_image(IMGS / image)
    assert screen is not None
    height, width = screen.shape[:2]
    noise = np.random.default_rng(7).integers(0, 30, size=(height + 50, width + 2 * 80, 3), dtype=np.uint8)
    boxed = noise.copy()
    boxed[50:, 80 : 80 + width] = screen

    plain = pipeline.process(screen, name=image)
    result = pipeline.process(cast(Image, boxed), name=image)

    assert result.errors == []
    assert result.model_dump(exclude={"file", "timings"}) == _shifted(plain, 80, 50)


PURCHASE_LABEL = (390, 2195, 270, 60)
SELL_LABEL = (755, 2205, 270, 55)
"""``(x, y, width, height)`` around the button labels of the 1080 x 2340 market screenshots."""


@pytest.mark.parametrize(
    ("image", "label"),
    [("Screenshot_20250403-212847.png", SELL_LABEL), ("Screenshot_20251103-174706.png", PURCHASE_LABEL)],
    ids=["purchase-tab-sell-unreadable", "sell-tab-purchase-unreadable"],
)
def test_one_readable_button_label_is_enough(pipeline: Pipeline, image: str, label: tuple[int, int, int, int]) -> None:
    # In small recordings the inactive tab's short label is often unreadable; the other
    # label in its place, Purchase left and Sell right, identifies the market.
    screen = read_image(IMGS / image)
    assert screen is not None
    x, y, w, h = label
    smudged = screen.copy()
    smudged[y : y + h, x : x + w] = cv2.GaussianBlur(screen[y : y + h, x : x + w], (51, 51), 0)

    result = pipeline.process(smudged, name=image)

    assert result.screen == ground_truth(IMGS / image)["screen"], result.warnings
    assert result.city_matched == ground_truth(IMGS / image)["city_matched"]
    assert len(result.cards) == len(ground_truth(IMGS / image)["cards"])


@pytest.mark.parametrize("image", TEST_IMAGES, ids=lambda p: p.name)
def test_screen_matches_ground_truth(pipeline: Pipeline, image: Path) -> None:
    result = pipeline.process(image)

    assert result.screen == ground_truth(image)["screen"], result.warnings
    assert result.timings.classify > 0


def _is_market_image(image: Path) -> bool:
    return ground_truth(image)["screen"] in MARKET_SCREENS


MARKET_IMAGES = [p for p in TEST_IMAGES if _is_market_image(p)]


@pytest.mark.parametrize("image", MARKET_IMAGES, ids=lambda p: p.name)
def test_every_market_image_has_a_labelled_city(image: Path) -> None:
    assert ground_truth(image)["city_matched"] in default_rules().cities


@pytest.mark.parametrize("image", MARKET_IMAGES, ids=lambda p: p.name)
def test_city_matches_ground_truth(pipeline: Pipeline, image: Path) -> None:
    result = pipeline.process(image)

    assert result.city_matched == ground_truth(image)["city_matched"], (result.city_raw, result.warnings)
    assert result.city_raw is not None
    assert result.city_score is not None and result.city_score >= default_rules().name_match_threshold


@pytest.mark.parametrize("image", MARKET_IMAGES, ids=lambda p: p.name)
def test_every_market_image_has_labelled_cards(image: Path) -> None:
    truth = ground_truth(image)
    cards = truth["cards"]
    keys = {"item_matched", "price", "price_pct", "weight", "partial"}
    if truth["screen"] == "purchase":
        keys |= {"stock", "sold_out"}

    assert cards
    for card in cards:
        assert card.keys() == keys
        assert card["item_matched"] is not None or card["price"] is not None, "a card needs a name or a price"
        if card.get("sold_out"):
            assert card["stock"] == 0, "a sold-out card has no stock"


def _partial_flags(cards: list[MarketCard]) -> list[bool]:
    return [card.partial for card in cards]


@pytest.mark.parametrize("image", MARKET_IMAGES, ids=lambda p: p.name)
def test_cards_found_match_ground_truth(pipeline: Pipeline, image: Path) -> None:
    # Which cards are found, in reading order, and which are cut off; their field
    # values are measured by the scoring script, not asserted here.
    result = pipeline.process(image)

    expected = [card["partial"] for card in ground_truth(image)["cards"]]
    assert _partial_flags(result.cards) == expected, [(c.item_raw, c.price) for c in result.cards]
    assert all(card.item_raw is not None or card.price is not None for card in result.cards)
    assert result.timings.segment > 0 and result.timings.ocr > 0


PURCHASE_IMAGES = [p for p in MARKET_IMAGES if ground_truth(p)["screen"] == "purchase"]
SELL_IMAGES = [p for p in MARKET_IMAGES if ground_truth(p)["screen"] == "sell"]


@pytest.mark.parametrize("image", PURCHASE_IMAGES, ids=lambda p: p.name)
def test_sold_out_flags_match_ground_truth(pipeline: Pipeline, image: Path) -> None:
    # Sold out is decided by colour, so it's asserted like the partial flags; the
    # stock values are read by OCR and measured by the scoring script.
    result = pipeline.process(image)

    expected = [card["sold_out"] for card in ground_truth(image)["cards"]]
    assert [card.sold_out for card in result.cards] == expected, [(c.item_raw, c.stock) for c in result.cards]
    assert all(card.stock == 0 for card in result.cards if card.sold_out)


MEAT_IN_STOCK = Path(__file__).parent / "icons" / "meat_in_stock.png"
"""The icon square of a Meat card with a stock of 6064, from a 1080 x 2340 screenshot."""


def test_meat_with_a_stock_is_not_sold_out(pipeline: Pipeline) -> None:
    # The red of the meat reaches into the stock strip, and more of it than in the tracked
    # images. So the icon of another screenshot is put into the Meat card of one of them,
    # enlarged to that screenshot's width: scaling the icon instead would dull its red.
    image, icon = read_image(IMGS / "snapshot_002.jpg"), read_image(MEAT_IN_STOCK)
    assert image is not None and icon is not None
    image = resized(image, 1080, cv2.INTER_CUBIC)
    [before] = [card for card in pipeline.process(image).cards if card.item_matched == "Meat"]
    assert before.stock != 6064 and before.bbox is not None
    left, top = before.bbox[0] + 22, before.bbox[1] + 32  # the square's place in a card of this width
    image[top : top + icon.shape[0], left : left + icon.shape[1]] = icon

    [meat] = [card for card in pipeline.process(image).cards if card.item_matched == "Meat"]

    assert (meat.stock, meat.sold_out) == (6064, False), meat.warnings


def test_a_picture_above_the_band_is_not_taken_for_the_label(pipeline: Pipeline) -> None:
    # A purchase notice touches the Peanuts card's top in this frame, so the card is found a
    # few pixels too high. Its stock strip then begins above the dark band, on a pink peanut.
    [(_, frame)] = read_frames(IMGS / "screencapture_after_reset.mp4", [ChosenFrame(index=4134, ms=0)])

    result = pipeline.process(frame)

    [peanuts] = [card for card in result.cards if card.item_matched == "Peanuts"]
    assert peanuts.sold_out is False
    assert not any(card.sold_out for card in result.cards)


def test_sold_out_goods_are_recognised_in_a_small_compressed_image(pipeline: Pipeline) -> None:
    # Small recordings blur the label's thin red letters into the dark band behind them.
    source = IMGS / "Screenshot_20250403-212831.png"
    image = read_image(source)
    assert image is not None
    ok, encoded = cv2.imencode(".jpg", resized(image, 592), [cv2.IMWRITE_JPEG_QUALITY, 40])
    assert ok

    result = pipeline.process(cast(Image, cv2.imdecode(encoded, cv2.IMREAD_COLOR)), name=source.name)

    expected = [card["sold_out"] for card in ground_truth(source)["cards"]]
    assert [card.sold_out for card in result.cards] == expected, [(c.item_raw, c.stock) for c in result.cards]


@pytest.mark.parametrize("image", SELL_IMAGES, ids=lambda p: p.name)
def test_sell_cards_have_no_stock(pipeline: Pipeline, image: Path) -> None:
    result = pipeline.process(image)

    assert result.cards
    assert all((card.stock, card.sold_out) == (None, None) for card in result.cards)


class StockBlindEngine:
    """Wraps an engine; reads nothing where the stock is read."""

    def __init__(self, engine: OcrEngine) -> None:
        self._engine = engine
        self.name = engine.name

    def read_block(self, image: Image) -> list[TextLine]:
        return self._engine.read_block(image)

    def read_line(self, image: Image, allowlist: str | None = None, white_text: bool = False) -> TextLine | None:
        if allowlist == STOCK_ALLOWLIST:
            return None
        return self._engine.read_line(image, allowlist, white_text)


def test_unreadable_stock_strip_leaves_stock_null_with_a_warning(engine: OcrEngine) -> None:
    result = Pipeline(StockBlindEngine(engine)).process(IMGS / "Screenshot_20250403-212831.png")

    assert result.screen == "purchase"
    in_stock = [card for card in result.cards if not card.sold_out]
    assert in_stock and any(card.sold_out for card in result.cards)
    for card in in_stock:
        assert (card.stock, card.sold_out) == (None, False)
        assert any("stock" in warning for warning in card.warnings), card.warnings


def test_cards_are_found_on_a_narrow_screen(pipeline: Pipeline, tmp_path: Path) -> None:
    # No 592 px wide market screenshot exists yet; shrink a 1080 px one.
    source = IMGS / "Screenshot_20251103-174706.png"
    image = read_image(source)
    assert image is not None
    narrow = tmp_path / source.name
    write_image(narrow, resized(image, 592))

    result = pipeline.process(narrow)

    assert result.screen == "sell"
    assert _partial_flags(result.cards) == [card["partial"] for card in ground_truth(source)["cards"]]


POPUP_IMAGES = [p for p in TEST_IMAGES if ground_truth(p)["screen"] == "products_info"]


@pytest.mark.parametrize("image", POPUP_IMAGES, ids=lambda p: p.name)
def test_every_popup_image_has_labelled_city_rows(image: Path) -> None:
    rows = ground_truth(image)["city_rows"]

    assert rows
    for row in rows:
        assert row.keys() == {"city_matched", "partial", "goods"}
        assert row["city_matched"] in default_rules().cities or row["goods"], "a city row needs a city or a priced good"
        for good in row["goods"]:
            assert good.keys() == {"item_matched", "price", "price_pct"}
            assert good["item_matched"] is not None or good["price"] is not None, "a good needs a name or a price"


def _city_rows_seen(result: ImageResult) -> list[tuple[str | None, bool]]:
    return [(row.city_matched, row.partial) for row in result.city_rows]


@pytest.mark.parametrize("image", POPUP_IMAGES, ids=lambda p: p.name)
def test_city_rows_found_match_ground_truth(pipeline: Pipeline, image: Path) -> None:
    # Which city rows are found, in order, which are cut off, and their cities; the
    # goods' values are measured by the scoring script, not asserted here.
    result = pipeline.process(image)

    expected = [(row["city_matched"], row["partial"]) for row in ground_truth(image)["city_rows"]]
    assert _city_rows_seen(result) == expected, [row.city_raw for row in result.city_rows]
    assert result.cards == []
    assert all(row.city_raw is not None or row.goods for row in result.city_rows)
    assert result.timings.segment > 0 and result.timings.ocr > 0


def test_city_rows_are_found_on_a_wide_screen(pipeline: Pipeline, tmp_path: Path) -> None:
    # No 1080 px wide popup screenshot exists yet; enlarge a 592 px one.
    source = IMGS / "snapshot_101.jpg"
    image = read_image(source)
    assert image is not None
    wide = tmp_path / source.name
    write_image(wide, resized(image, 1080, cv2.INTER_CUBIC))

    result = pipeline.process(wide)

    assert result.screen == "products_info"
    expected = [(row["city_matched"], row["partial"]) for row in ground_truth(source)["city_rows"]]
    assert _city_rows_seen(result) == expected
    assert [len(row.goods) for row in result.city_rows] == [len(row["goods"]) for row in ground_truth(source)["city_rows"]]


def test_every_goods_cell_of_a_taller_city_card_is_read(pipeline: Pipeline, tmp_path: Path) -> None:
    # Made up, unlike dutch_products_info_opened.jpg, which shows real opened cards: Manila's
    # row of goods cells is repeated below itself, which makes its card one row taller and
    # pushes the cards below down (Jamaica out of view).
    source = IMGS / "snapshot_101.jpg"
    image = read_image(source)
    assert image is not None
    cells_row = image[324:406].copy()  # Leather and Meat with a little card around them
    taller = np.concatenate([image[:406], cells_row, image[406 : image.shape[0] - len(cells_row)]])
    taller[1017:] = image[1017:]  # the panel's footer stays where it was and cuts the list off
    expanded = tmp_path / source.name
    write_image(expanded, cast(Image, taller))

    result = pipeline.process(expanded)

    assert result.screen == "products_info"
    manila = result.city_rows[0]
    assert (manila.city_matched, manila.partial) == ("Manila", False)
    assert len(manila.goods) == 4  # their values are measured by the scoring script, not asserted here
    # Jamaica's sliver is too thin to hold its name.
    assert _city_rows_seen(result)[1:] == [("Boston", False), ("Nassau", False), ("Santo Domingo", False)]


def test_taller_city_card_cut_off_by_the_footer_is_partial(pipeline: Pipeline, tmp_path: Path) -> None:
    # Made up like the test above: Santo Domingo's row of cells is repeated twice, so
    # its card runs into the footer through its last row, yet stays taller than a
    # collapsed card.
    source = IMGS / "snapshot_101.jpg"
    image = read_image(source)
    assert image is not None
    cells_row = image[802:884].copy()
    taller = np.concatenate([image[:884], cells_row, cells_row, image[884 : image.shape[0] - 2 * len(cells_row)]])
    taller[1017:] = image[1017:]
    expanded = tmp_path / source.name
    write_image(expanded, cast(Image, taller))

    result = pipeline.process(expanded)

    assert _city_rows_seen(result) == [
        ("Manila", False),
        ("Boston", False),
        ("Nassau", False),
        ("Santo Domingo", True),
    ]


@pytest.mark.parametrize("pixels", [5, 10])
def test_one_cell_found_too_tall_does_not_make_the_others_cut_off(pipeline: Pipeline, pixels: int) -> None:
    # While the list is scrolled, a highlighted cell can touch the golden ornament of the title bar,
    # and is then found together with it. Here, Aden's Porcelain is made taller.
    source = IMGS / "snapshot_201.jpg"
    image = read_image(source)
    assert image is not None
    image[309 - pixels : 309, 247:426] = image[311, 300]

    result = pipeline.process(image, name=source.name)

    assert [row.partial for row in result.city_rows] == [False] * 5


def test_opened_card_showing_only_shareable_goods_has_no_city(pipeline: Pipeline) -> None:
    # The list of this image scrolled on by 330 pixels: of the card at the top, only "Shareable goods"
    # cells are left, and it's as high as a collapsed card. Their text is not the city's name.
    source = IMGS / "german_products_info_scrolled.jpg"
    image = read_image(source)
    assert image is not None
    scrolled = np.concatenate([image[:460], image[460 + 330 :]])

    result = pipeline.process(cast(Image, scrolled), name=source.name)

    assert _city_rows_seen(result) == [("Calicut", True)], [row.city_raw for row in result.city_rows]


def test_unreadable_title_plate_leaves_city_null_with_a_warning(pipeline: Pipeline, tmp_path: Path) -> None:
    source = IMGS / "Screenshot_20250403-212831.png"
    image = read_image(source)
    assert image is not None
    height, width = image.shape[:2]
    # Paint over the header's top-left, where the city name is; the buttons stay.
    image[: height // 4, : width * 3 // 4] = (40, 40, 40)
    painted = tmp_path / source.name
    write_image(painted, image)

    result = pipeline.process(painted)

    assert result.errors == []
    assert result.screen == "purchase"
    assert (result.city_raw, result.city_matched, result.city_score) == (None, None, None)
    assert any("city" in warning for warning in result.warnings), result.warnings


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
    result = Pipeline(FixedTextEngine()).process(IMGS / image)

    assert result.errors == []
    assert result.screen == "unknown"
    assert any("Qwerty" in warning for warning in result.warnings), result.warnings


def test_label_read_with_stray_marks_around_it_is_confirmed() -> None:
    # Ornaments and the close button next to the popup title come out as junk.
    engine = FixedTextEngine("oo | Products Info TNA x)")

    result = Pipeline(engine).process(IMGS / "snapshot_101.jpg")

    assert result.screen == "products_info", result.warnings


def test_screens_are_recognised_by_the_labels_of_the_rules(tmp_path: Path) -> None:
    english, *_ = bundled_rules_data()["languages"]
    labels = english["labels"] | {"products_info": "Warenkunde"}
    rules = load_rules(write_rules(tmp_path, languages=[english | {"labels": labels}]))

    def screen(title: str) -> str:
        return Pipeline(FixedTextEngine(title), rules=rules).process(IMGS / "snapshot_101.jpg").screen

    assert (screen("Warenkunde"), screen("Products Info")) == ("products_info", "unknown")


def test_part_of_a_label_is_not_confirmed() -> None:
    result = Pipeline(FixedTextEngine("Info")).process(IMGS / "snapshot_101.jpg")

    assert result.screen == "unknown", result.warnings


@pytest.mark.parametrize("image", ["Screenshot_20250403-212831.png", "snapshot_101.jpg"])
def test_cards_and_goods_are_validated_against_the_given_rules(engine: OcrEngine, image: str, tmp_path: Path) -> None:
    # Rules that no real card agrees with.
    wrong = [{"name": name, "weight": 1, "base_price": 1} for name in default_rules().items]
    result = Pipeline(engine, rules=load_rules(write_rules(tmp_path, items=wrong))).process(IMGS / image)

    entries: list[MarketCard | PricedGood] = [*result.cards, *(good for row in result.city_rows for good in row.goods)]
    checked = [e for e in entries if e.item_matched is not None and e.price is not None and e.price_pct is not None]
    assert checked, "the image should give matched, priced entries"
    for entry in checked:
        assert any("base price" in warning for warning in entry.warnings), entry.warnings
    for card in result.cards:
        if card.item_matched is not None and card.weight is not None:
            assert any("the rules' 1" in warning for warning in card.warnings), card.warnings
