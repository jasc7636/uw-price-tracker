"""The Pipeline: built once with an OCR engine, then turns one image (a path or a decoded image) into one ImageResult."""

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
from uncharted_waters_ocr.models import MARKET_SCREENS, BBox, ImageResult, MarketCard, PopupCityRow, PricedGood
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
)
from uncharted_waters_ocr.screens.products_info import CityCardRegion, cell_text_crop, find_city_cards, read_city_name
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
        from_file = isinstance(source, Path)
        result = ImageResult(
            file=name or (str(source) if from_file else "image"),
            engine=self._engine.name,
            fallback_engine=None if self._fallback is None else self._fallback.name,
        )
        path = Path(result.file)
        start = time.perf_counter()
        try:
            if isinstance(source, Path):
                with _stage(result, "load"):
                    image = _load_image(source)
            else:
                image = source
            image, dx, dy = trim_bars(image)

            with _stage(result, "classify"):
                classification = classify(image, self._rules.language.labels, self._engine, self._fallback)
            result.screen = classification.screen
            if result.screen != "unknown":
                result.language = self._rules.language.code
            result.warnings.extend(classification.warnings)
            log.debug("%s: %s, regions %s", path, classification.screen, classification.regions)

            overlays = classification_overlays(classification)
            if result.screen in MARKET_SCREENS:
                overlays.extend(self._read_city(image, result))
                overlays.extend(self._read_cards(image, classification, result))
            elif result.screen == "products_info":
                overlays.extend(self._read_city_rows(image, classification, result))

            if self._debug is not None:
                self._debug.write(path, image, overlays, caption=f"screen: {classification.screen}")
            _move_boxes(result, dx, dy)
        except Exception as exc:
            log.debug("failed to process %s", path, exc_info=True)
            result.errors.append(f"{type(exc).__name__}: {exc}")
            if not isinstance(exc, ImageLoadError):
                result.bug = exc
        result.timings.total = _ms_since(start)
        return result

    def _read_city(self, image: Image, result: ImageResult) -> list[Overlay]:
        """Fill in the market screen's city; returns the debug overlays for it."""
        with _stage(result, "segment"):
            plate = find_title_plate(image)
        if plate is None:
            result.warnings.append("city title plate not found; city unknown")
            return []

        with _stage(result, "ocr"):
            chosen = self._reader.read(
                lambda engine: patches.city_name(read_title_plate(image, plate, engine), self._rules)
            )
        line = chosen.value
        if line is None:
            result.warnings.append("city title plate unreadable; city unknown")
            return [title_plate_overlay(plate, None, None)]

        _set_city(result, line, chosen.engine, result.warnings, self._rules)
        result.city_warnings.extend(chosen.warnings)
        return [title_plate_overlay(plate, line.text, result.city_matched)]

    def _read_cards(self, image: Image, classification: Classification, result: ImageResult) -> list[Overlay]:
        """Fill in the market screen's item cards; returns the debug overlays for them."""
        with _stage(result, "segment"):
            regions = find_cards(image, _footer_top(classification))
            crops = [card_text_crop(image, region) for region in regions]
            notices = find_notices(image, regions) if result.screen == "purchase" else []
        if not regions:
            result.warnings.append("no item cards found")
            return []

        overlays = []
        for region, crop in zip(regions, crops, strict=True):
            with _stage(result, "ocr"):
                chosen = self._reader.read(
                    lambda engine: patches.card_text(engine.read_block(crop), region.partial, self._rules),
                    partial=region.partial,
                )
            card = chosen.value
            log.debug("card at %s by %s: %s", region.box, chosen.engine, card)
            overlays.extend(card_overlays(region, card))
            if card is None:
                continue
            card.bbox = _bbox(region.box)
            _record_read(card, chosen)
            if result.screen == "purchase":
                overlays.extend(self._read_stock(image, region, card, result, notices))
            validate(card, self._rules)
            result.cards.append(card)
        return overlays

    def _read_stock(
        self, image: Image, region: CardRegion, card: MarketCard, result: ImageResult, notices: list[Box]
    ) -> list[Overlay]:
        """Fill in the Purchase card's stock and sold-out status; returns the debug overlay for them.

        A stock strip under a purchase notice (see ``find_notices``) is cut off, like one
        cut off by the screen's edge: its stock is unknown.
        """
        strip = region.stock_strip
        if strip is None:
            card.warnings.append("stock strip cut off or icon not found; stock unknown")
            return []
        if covered(strip, notices):
            card.warnings.append("stock strip covered by a purchase notice; stock unknown")
            return []

        with _stage(result, "segment"):
            sold_out = is_sold_out(image, strip)
        card.sold_out = sold_out
        if sold_out:
            card.stock = 0
            return [stock_overlay(strip, card)]

        with _stage(result, "ocr"):
            chosen = self._reader.read(
                lambda engine: patches.stock_strip(read_stock_strip(image, strip, engine), self._rules),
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

    def _read_city_rows(self, image: Image, classification: Classification, result: ImageResult) -> list[Overlay]:
        """Fill in the popup's city rows; returns the debug overlays for them."""
        title_bar = next(r.box for r in classification.regions if r.kind == "title_bar" and r.confirmed)
        with _stage(result, "segment"):
            regions = find_city_cards(image, title_bar)
        if not regions:
            result.warnings.append("no city cards found in the Products Info popup")
            return []

        overlays = []
        for region in regions:
            row, row_overlays = self._read_city_row(image, region, result)
            overlays.extend(city_row_overlays(region, row))
            overlays.extend(row_overlays)
            if row is not None:
                result.city_rows.append(row)
        return overlays

    def _read_city_row(
        self, image: Image, region: CityCardRegion, result: ImageResult
    ) -> tuple[PopupCityRow | None, list[Overlay]]:
        """One city card read; None when neither its city name nor any priced good is readable."""
        row = PopupCityRow(partial=region.partial)
        if region.name_area is None:
            row.warnings.append("city name cut off; city unknown")
        else:
            with _stage(result, "ocr"):
                name = self._reader.read(
                    lambda engine: patches.city_name(read_city_name(image, region, engine), self._rules),
                    partial=region.partial,
                )
            if name.value is None:
                row.warnings.append("city name unreadable; city unknown")
            else:
                _set_city(row, name.value, name.engine, row.warnings, self._rules)
                row.warnings.extend(name.warnings)

        overlays = []
        for cell in region.cells:
            with _stage(result, "segment"):
                crop = cell_text_crop(image, cell)
            with _stage(result, "ocr"):
                # Partial like the readings it gives: a good of a cut-off city row is never read again.
                chosen = self._reader.read(
                    lambda engine: patches.goods_cell(engine.read_block(crop), cell.partial, self._rules),
                    partial=region.partial,
                )
            good = chosen.value
            log.debug("goods cell at %s by %s: %s", cell.box, chosen.engine, good)
            overlays.append(goods_cell_overlay(cell, good))
            if good is not None:
                good.bbox = _bbox(cell.box)
                _record_read(good, chosen)
                validate(good, self._rules)
                row.goods.append(good)
        log.debug("city card at %s: %r -> %s", region.box, row.city_raw, row.city_matched)
        if row.city_raw is None and not row.goods:
            return None, overlays
        return row, overlays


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
def _stage(result: ImageResult, name: Literal["load", "classify", "segment", "ocr"]) -> Iterator[None]:
    """Add the time spent inside to a stage of ``result``, and to the stage's span and metrics during a job.

    Every block of the stage ``ocr`` reads one patch. A block that fails counts only for the span and the metrics.
    """
    start = time.perf_counter()
    with tracing.stage(name, reads=1 if name == "ocr" else 0):
        yield
    setattr(result.timings, name, getattr(result.timings, name) + _ms_since(start))


def _ms_since(start: float) -> float:
    return round((time.perf_counter() - start) * 1000, 3)
