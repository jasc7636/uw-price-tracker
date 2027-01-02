"""The Pipeline: built once with an OCR engine, then turns one image (a path or a decoded image) into one ImageResult.

It works in two steps. ``read`` finds out which screen the image shows, finds its parts and
reads their text with the first engine. Only the popup's title and the market's button labels may
be read with the fallback engine too, because the screen decides what there is to read. ``interpret`` then
matches the names with those of the upload's language, takes the numbers from the text, and
reads again with the fallback engine what makes no sense. Between the steps, the language is
found out from the text (see ``language``), for which a recording may need several frames.
``process`` does all of it for a single image.
"""

import logging
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Literal, cast

import cv2
import numpy as np

from uncharted_waters_ocr.debug import (
    DebugSink,
    Overlay,
    card_overlays,
    city_row_overlays,
    classification_overlays,
    goods_cell_overlay,
    stock_overlay,
    title_plate_overlay,
)
from uncharted_waters_ocr import fallback as patches
from uncharted_waters_ocr import tracing
from uncharted_waters_ocr.fallback import Chosen, FallbackReader, min_confidence_from_environment
from uncharted_waters_ocr.image_text import CardText, CellText, CityCardText, ImageText, StockText
from uncharted_waters_ocr.language import LanguageChoice
from uncharted_waters_ocr.models import (
    MARKET_SCREENS,
    BBox,
    ImageResult,
    MarketCard,
    PopupCityRow,
    PricedGood,
    Timings,
)
from uncharted_waters_ocr.ocr import Box, Image, OcrEngine, TextLine
from uncharted_waters_ocr.parsing import parse_stock
from uncharted_waters_ocr.preprocess import trim_bars
from uncharted_waters_ocr.screens.classifier import Classification, classify
from uncharted_waters_ocr.screens.market import (
    CardRegion,
    card_text_crop,
    covered,
    find_cards,
    find_notices,
    find_title_plate,
    is_sold_out,
    read_stock_strip,
    read_title_plate,
    read_title_strip,
    title_strip,
)
from uncharted_waters_ocr.screens.products_info import cell_text_crop, find_city_cards, read_city_name
from uncharted_waters_ocr.rules import Rules, default_rules
from uncharted_waters_ocr.validation import match_city, validate

log = logging.getLogger(__name__)


class ImageLoadError(Exception):
    """The file exists but can't be decoded as an image."""


class Pipeline:
    def __init__(
        self,
        engine: OcrEngine,
        debug: DebugSink | None = None,
        rules: Rules | None = None,
        fallback: OcrEngine | None = None,
        min_confidence: float | None = None,
    ) -> None:
        """``rules`` hold the game data that names are matched and readings checked against;
        by default ``default_rules()``, loaded here so that a broken rules file fails at once.

        ``engine`` reads everything. ``fallback``, when given, reads a patch again when
        ``engine``'s read of it can't be trusted, including a confidence below
        ``min_confidence`` (by default ``OCR_FALLBACK_MIN_CONFIDENCE`` or 0.50; an invalid
        value raises ``ValueError`` here). See ``uncharted_waters_ocr.fallback``.
        """
        self._engine = engine
        self._fallback = fallback
        self._debug = debug
        self._rules = default_rules() if rules is None else rules
        self._labels = [language.labels for language in self._rules.languages]
        if min_confidence is None:
            min_confidence = patches.DEFAULT_MIN_CONFIDENCE if fallback is None else min_confidence_from_environment()
        self._reader = FallbackReader(engine, fallback, min_confidence)

    @property
    def rules(self) -> Rules:
        """The game data names are matched and readings checked against."""
        return self._rules

    def process(self, source: Path | Image, name: str | None = None) -> ImageResult:
        """Process one image: a file, or an already decoded BGR image (a video frame, say).

        The result's ``file`` is ``name``, by default the path (``"image"`` for a decoded
        image); the debug image is named after it. Never raises: any failure becomes an
        error in the result.
        """
        text = ImageText(name or (str(source) if isinstance(source, Path) else "image"))
        result: ImageResult | None = None
        try:
            if isinstance(source, Path):
                with _total(text.timings), _stage(text.timings, "load"):
                    image = _load_image(source)
            else:
                image = source
            self._read(image, text)
            with _total(text.timings):
                choice = LanguageChoice(self._rules)
                choice.add(text)
            result = self._result(text, choice.best())
            self._interpret(text, image, result)
        except Exception as exc:
            log.debug("failed to process %s", text.file, exc_info=True)
            result = self._result(text, None) if result is None else result
            result.errors.append(_describe(exc))
            if not isinstance(exc, ImageLoadError):
                result.bug = exc
        return result

    def read(self, image: Image, name: str | None = None) -> ImageText:
        """The first step for one decoded image: which screen it shows, and the text in it. No name is matched.

        Nothing of the image itself is kept. ``name`` is as for ``process``. Never raises: a
        failure is the text's ``error``.
        """
        text = ImageText(name or "image")
        try:
            self._read(image, text)
        except Exception as exc:
            log.debug("failed to read %s", text.file, exc_info=True)
            text.error = _describe(exc)
        return text

    def interpret(self, text: ImageText, image: Image, language: str | None) -> ImageResult:
        """The second step for one image: the values in ``text``, which ``read`` returned for the same ``image``.

        ``language`` is the code of the upload's language. Only an image without a known screen,
        in which there is nothing to interpret, can do without one.
        Patches whose text makes no sense are read again with the fallback engine. Never
        raises: any failure, also one of ``read``, becomes an error in the result. The result
        has no ``bug``, since an exception would keep the image in memory.
        """
        result = self._result(text, language)
        if text.error is not None:
            result.errors.append(text.error)
            return result
        try:
            self._interpret(text, image, result)
        except Exception as exc:
            log.debug("failed to interpret %s", text.file, exc_info=True)
            result.errors.append(_describe(exc))
        return result

    def _result(self, text: ImageText, language: str | None) -> ImageResult:
        """The result of an image as far as it is known before ``text`` is interpreted."""
        result = ImageResult(
            file=text.file,
            engine=self._engine.name,
            fallback_engine=None if self._fallback is None else self._fallback.name,
            timings=text.timings.model_copy(),
        )
        if text.classification is not None:
            result.screen = text.classification.screen
            result.warnings.extend(text.classification.warnings)
        if result.screen != "unknown":
            result.language = language
        return result

    # --- the first step: reading ---------------------------------------------------------

    def _read(self, image: Image, text: ImageText) -> None:
        """Fill in ``text`` with what the image says."""
        with _total(text.timings):
            screen, left, top = trim_bars(image)
            text.screen_area = Box(left, top, screen.shape[1], screen.shape[0])

            with _stage(text.timings, "classify"):
                classification = classify(screen, self._labels, self._engine, self._fallback)
            text.classification = classification
            log.debug("%s: %s, regions %s", text.file, classification.screen, classification.regions)

            if classification.screen in MARKET_SCREENS:
                self._read_title_plate(screen, text)
                self._read_cards(screen, classification, text)
            elif classification.screen == "products_info":
                self._read_city_cards(screen, classification, text)

    def _read_title_plate(self, screen: Image, text: ImageText) -> None:
        with _stage(text.timings, "segment"):
            plate = find_title_plate(screen)
        if plate is None:
            return
        text.title_plate = plate
        with _stage(text.timings, "ocr", reads=1):
            text.city = read_title_plate(screen, plate, self._engine, self._rules.city_characters)

    def _read_cards(self, screen: Image, classification: Classification, text: ImageText) -> None:
        """Read the market screen's item cards, whether or not their text turns out to make sense."""
        with _stage(text.timings, "segment"):
            regions = find_cards(screen, _footer_top(classification))
            crops = [card_text_crop(screen, region) for region in regions]
            purchase = classification.screen == "purchase"
            notices = find_notices(screen, regions) if purchase else []
        for region, crop in zip(regions, crops, strict=True):
            with _stage(text.timings, "ocr", reads=1):
                lines = self._engine.read_block(crop)
            stock = self._read_stock(screen, region, notices, text.timings) if purchase else None
            text.cards.append(CardText(region, lines, stock))

    def _read_stock(self, screen: Image, region: CardRegion, notices: list[Box], timings: Timings) -> StockText:
        """Read a Purchase card's stock, unless the good is sold out or the strip can't be seen.

        A stock strip under a purchase notice (see ``find_notices``) is cut off, like one
        cut off by the screen's edge: its stock is unknown. So is one that the compass reaches
        into, since only the last digits may be left of it.
        """
        if region.under_compass:
            return StockText("under_compass")
        strip = region.stock_strip
        if strip is None:
            return StockText("cut_off")
        if covered(strip, notices):
            return StockText("covered")
        with _stage(timings, "segment"):
            sold_out = is_sold_out(screen, strip)
        if sold_out:
            return StockText("sold_out")
        with _stage(timings, "ocr", reads=1):
            return StockText("read", read_stock_strip(screen, strip, self._engine))

    def _read_city_cards(self, screen: Image, classification: Classification, text: ImageText) -> None:
        """Read the popup's city cards: the name and the goods cells of each."""
        title_bar = next(r.box for r in classification.regions if r.kind == "title_bar" and r.confirmed)
        with _stage(text.timings, "segment"):
            regions = find_city_cards(screen, title_bar)
        for region in regions:
            name = None
            if region.name_area is not None:
                with _stage(text.timings, "ocr", reads=1):
                    name = read_city_name(screen, region, self._engine, self._rules.city_characters)
            cells = []
            for cell in region.cells:
                with _stage(text.timings, "segment"):
                    crop = cell_text_crop(screen, cell)
                with _stage(text.timings, "ocr", reads=1):
                    cells.append(CellText(cell, self._engine.read_block(crop)))
            text.city_cards.append(CityCardText(region, name, cells))

    # --- the second step: interpreting ---------------------------------------------------

    def _interpret(self, text: ImageText, image: Image, result: ImageResult) -> None:
        """Fill in ``result`` with the values in ``text``, and write the debug image."""
        assert text.classification is not None, "a text without an error has a classification"
        with _total(result.timings):
            rules = self._rules if result.language is None else self._rules.in_language(result.language)
            area = text.screen_area
            screen = image[area.y : area.y + area.height, area.x : area.x + area.width]
            overlays = classification_overlays(text.classification)
            if result.screen in MARKET_SCREENS:
                overlays.extend(self._interpret_city(screen, text, result, rules))
                overlays.extend(self._interpret_cards(screen, text, result, rules))
            elif result.screen == "products_info":
                overlays.extend(self._interpret_city_cards(screen, text, result, rules))

            if self._debug is not None:
                self._debug.write(Path(text.file), screen, overlays, caption=f"screen: {result.screen}")
            _move_boxes(result, area.x, area.y)

    def _interpret_city(self, screen: Image, text: ImageText, result: ImageResult, rules: Rules) -> list[Overlay]:
        """Fill in the market screen's city; returns the debug overlays for it."""

        def read_strip(engine: OcrEngine) -> patches.Interpreted[TextLine | None]:
            return patches.city_strip(read_title_strip(screen, engine, rules.city_characters), rules)

        plate = text.title_plate
        with _stage(result.timings, "ocr"):
            if plate is None:
                chosen = self._reader.read_with_fallback(read_strip)
            else:
                chosen = self._reader.choose(
                    text.city,
                    lambda line: patches.city_name(line, rules),
                    lambda engine: read_title_plate(screen, plate, engine, rules.city_characters),
                    read_wider=read_strip,
                )
        if chosen is None:
            result.warnings.append("city title plate not found; city unknown")
            return []
        area = plate or title_strip(screen)
        line = chosen.value
        if line is None:
            result.warnings.append("city title plate unreadable; city unknown")
            return [title_plate_overlay(area, None, None)]

        _set_city(result, line, chosen.engine, result.warnings, rules)
        result.city_warnings.extend(chosen.warnings)
        return [title_plate_overlay(area, line.text, result.city_matched)]

    def _interpret_cards(self, screen: Image, text: ImageText, result: ImageResult, rules: Rules) -> list[Overlay]:
        """Fill in the market screen's item cards; returns the debug overlays for them."""
        if not text.cards:
            result.warnings.append("no item cards found")
            return []

        overlays = []
        for card_text in text.cards:
            region = card_text.region
            with _stage(result.timings, "ocr"):
                chosen = self._reader.choose(
                    card_text.lines,
                    lambda lines: patches.card_text(lines, region.partial, rules),
                    lambda engine: engine.read_block(card_text_crop(screen, region)),
                    partial=region.partial,
                )
            card = chosen.value
            log.debug("card at %s by %s: %s", region.box, chosen.engine, card)
            overlays.extend(card_overlays(region, card))
            if card is None:
                if card_text.stock is not None and card_text.stock.state == "read":
                    self._reader.count_unused(card_text.stock.line)
                continue
            card.bbox = _bbox(region.box)
            _record_read(card, chosen)
            if card_text.stock is not None:
                overlays.extend(self._interpret_stock(screen, region, card_text.stock, card, result.timings))
            validate(card, rules)
            result.cards.append(card)
        return overlays

    def _interpret_stock(
        self, screen: Image, region: CardRegion, stock: StockText, card: MarketCard, timings: Timings
    ) -> list[Overlay]:
        """Fill in the Purchase card's stock and sold-out status; returns the debug overlay for them."""
        if stock.state == "under_compass":  # no warning: nobody can do anything about it
            return []
        strip = region.stock_strip
        if strip is None or stock.state == "cut_off":
            card.warnings.append("stock strip cut off or icon not found; stock unknown")
            return []
        if stock.state == "covered":
            card.warnings.append("stock strip covered by a purchase notice; stock unknown")
            return []

        card.sold_out = stock.state == "sold_out"
        if card.sold_out:
            card.stock = 0
            return [stock_overlay(strip, card)]

        with _stage(timings, "ocr"):
            chosen = self._reader.choose(
                stock.line,
                lambda line: patches.stock_strip(line, self._rules),
                lambda engine: read_stock_strip(screen, strip, engine),
                partial=region.partial,
            )
        line = chosen.value
        card.stock = parse_stock(line.text) if line is not None else None
        log.debug("stock at %s: %r -> %s", strip, line.text if line else None, card.stock)
        card.warnings.extend(chosen.warnings)
        if line is not None:
            card.stock_raw, card.confidence["stock"], card.engines["stock"] = line.text, line.confidence, chosen.engine
        if card.stock is None:
            seen = f"read {line.text!r}" if line is not None else "nothing read"
            card.warnings.append(f"stock strip unreadable ({seen}); stock unknown")
        return [stock_overlay(strip, card)]

    def _interpret_city_cards(self, screen: Image, text: ImageText, result: ImageResult, rules: Rules) -> list[Overlay]:
        """Fill in the popup's city rows; returns the debug overlays for them."""
        if not text.city_cards:
            result.warnings.append("no city cards found in the Products Info popup")
            return []

        overlays = []
        for city_card in text.city_cards:
            row, row_overlays = self._interpret_city_card(screen, city_card, result.timings, rules)
            overlays.extend(city_row_overlays(city_card.region, row))
            overlays.extend(row_overlays)
            if row is not None:
                result.city_rows.append(row)
        return overlays

    def _interpret_city_card(
        self, screen: Image, city_card: CityCardText, timings: Timings, rules: Rules
    ) -> tuple[PopupCityRow | None, list[Overlay]]:
        """The row of one city card; None when neither its city name nor any priced good is readable."""
        region = city_card.region
        row = PopupCityRow(partial=region.partial)
        if region.name_area is None:
            row.warnings.append("city name cut off; city unknown")
        else:
            with _stage(timings, "ocr"):
                name = self._reader.choose(
                    city_card.name,
                    lambda line: patches.city_name(line, rules),
                    lambda engine: read_city_name(screen, region, engine, rules.city_characters),
                    partial=region.partial,
                )
            if name.value is None:
                row.warnings.append("city name unreadable; city unknown")
            else:
                _set_city(row, name.value, name.engine, row.warnings, rules)
                row.warnings.extend(name.warnings)

        overlays = []
        for cell_text in city_card.cells:
            cell = cell_text.cell
            with _stage(timings, "ocr"):
                # Partial like the readings it gives: a good of a cut-off city row is never read again.
                chosen = self._reader.choose(
                    cell_text.lines,
                    lambda lines: patches.goods_cell(lines, cell.partial, rules),
                    lambda engine: engine.read_block(cell_text_crop(screen, cell)),
                    partial=region.partial,
                )
            good = chosen.value
            log.debug("goods cell at %s by %s: %s", cell.box, chosen.engine, good)
            overlays.append(goods_cell_overlay(cell, good))
            if good is not None:
                good.bbox = _bbox(cell.box)
                _record_read(good, chosen)
                validate(good, rules)
                row.goods.append(good)
        log.debug("city card at %s: %r -> %s", region.box, row.city_raw, row.city_matched)
        if row.city_raw is None and not row.goods:
            return None, overlays
        return row, overlays


def _describe(exc: Exception) -> str:
    return f"{type(exc).__name__}: {exc}"


def _set_city(
    target: ImageResult | PopupCityRow, line: TextLine, engine: str, warnings: list[str], rules: Rules
) -> None:
    """Fill in the city that ``engine`` read in ``line`` and its match; warn into ``warnings`` when nothing matches."""
    raw = line.text
    match = match_city(raw, rules)
    target.city_raw, target.city_matched, target.city_score = raw, match.matched, match.score
    target.city_confidence, target.city_engine = line.confidence, engine
    log.debug("city %r -> %s (%s)", raw, match.matched, match.score)
    if match.matched is None:
        warnings.append(f"city {raw!r} matches no known city well enough (best score {match.score})")


def _record_read(target: MarketCard | PricedGood, chosen: Chosen[object]) -> None:
    """Note on ``target`` the engine that read each of its fields so far, and the other engine's read."""
    target.engines.update(dict.fromkeys(target.confidence, chosen.engine))
    target.warnings.extend(chosen.warnings)


def _move_boxes(result: ImageResult, dx: int, dy: int) -> None:
    """Move every box in ``result`` by (dx, dy): from the trimmed image back to the whole one."""
    targets: list[MarketCard | PricedGood] = [*result.cards, *(good for row in result.city_rows for good in row.goods)]
    for target in targets:
        if target.bbox is not None:
            x, y, w, h = target.bbox
            target.bbox = (x + dx, y + dy, w, h)


def _bbox(box: Box) -> BBox:
    return (box.x, box.y, box.width, box.height)


def _footer_top(classification: Classification) -> int | None:
    """Where the market's footer starts: the top of the confirmed Purchase / Sell buttons."""
    buttons = [r.box.y for r in classification.regions if r.kind == "button" and r.confirmed]
    return min(buttons) if buttons else None


def _load_image(path: Path) -> Image:
    # imdecode instead of imread: imread can't open non-ASCII paths on Windows
    # and gives no reason when it fails.
    data = np.frombuffer(path.read_bytes(), dtype=np.uint8)
    image = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if image is None:
        raise ImageLoadError(f"cannot decode {path} as an image")
    return cast(Image, image)  # IMREAD_COLOR always decodes to 8-bit BGR


@contextmanager
def _stage(timings: Timings, name: Literal["load", "classify", "segment", "ocr"], reads: int = 0) -> Iterator[None]:
    """Add the time spent inside to a stage of ``timings``, and to the stage's span and metrics during a job.

    ``reads`` is how many patches the first engine reads inside, for the stage ``ocr``. A block that fails
    counts only for the span and the metrics.
    """
    start = time.perf_counter()
    with tracing.stage(name, reads):
        yield
    setattr(timings, name, getattr(timings, name) + _ms_since(start))


@contextmanager
def _total(timings: Timings) -> Iterator[None]:
    """Add the time spent inside to the total of ``timings``, also when it fails."""
    start = time.perf_counter()
    try:
        yield
    finally:
        timings.total = round(timings.total + _ms_since(start), 3)


def _ms_since(start: float) -> float:
    return round((time.perf_counter() - start) * 1000, 3)
