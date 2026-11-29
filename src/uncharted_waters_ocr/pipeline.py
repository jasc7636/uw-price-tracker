"""The Pipeline: built once with an OCR engine, then turns one image path into one ImageResult."""

import logging
import time
from pathlib import Path
from typing import cast

import cv2
import numpy as np

from uncharted_waters_ocr.debug import (
    DebugSink,
    Overlay,
    card_overlays,
    classification_overlays,
    stock_overlay,
    title_plate_overlay,
)
from uncharted_waters_ocr.models import MARKET_SCREENS, ImageResult, MarketCard
from uncharted_waters_ocr.ocr import Image, OcrEngine
from uncharted_waters_ocr.parsing import market_card_from_lines, parse_stock
from uncharted_waters_ocr.screens.classifier import Classification, classify
from uncharted_waters_ocr.screens.market import (
    CardRegion,
    card_text_crop,
    find_cards,
    find_title_plate,
    is_sold_out,
    read_stock_strip,
    read_title_plate,
)
from uncharted_waters_ocr.validation import match_city

log = logging.getLogger(__name__)


class ImageLoadError(Exception):
    """The file exists but can't be decoded as an image."""


class Pipeline:
    def __init__(self, engine: OcrEngine, debug: DebugSink | None = None) -> None:
        self._engine = engine
        self._debug = debug

    def process(self, path: Path) -> ImageResult:
        """Process one image. Never raises: any failure becomes an error in the result."""
        result = ImageResult(file=str(path), engine=self._engine.name)
        start = time.perf_counter()
        try:
            image = _load_image(path)
            result.timings.load = _ms_since(start)

            stage = time.perf_counter()
            classification = classify(image, self._engine)
            result.timings.classify = _ms_since(stage)
            result.screen = classification.screen
            result.warnings.extend(classification.warnings)
            log.debug("%s: %s, regions %s", path, classification.screen, classification.regions)

            overlays = classification_overlays(classification)
            if result.screen in MARKET_SCREENS:
                overlays.extend(self._read_city(image, result))
                overlays.extend(self._read_cards(image, classification, result))

            if self._debug is not None:
                self._debug.write(path, image, overlays, caption=f"screen: {classification.screen}")
        except Exception as exc:
            log.debug("failed to process %s", path, exc_info=True)
            result.errors.append(f"{type(exc).__name__}: {exc}")
        result.timings.total = _ms_since(start)
        return result

    def _read_city(self, image: Image, result: ImageResult) -> list[Overlay]:
        """Fill in the market screen's city; returns the debug overlays for it."""
        stage = time.perf_counter()
        plate = find_title_plate(image)
        result.timings.segment += _ms_since(stage)
        if plate is None:
            result.warnings.append("city title plate not found; city unknown")
            return []

        stage = time.perf_counter()
        line = read_title_plate(image, plate, self._engine)
        result.timings.ocr += _ms_since(stage)
        if line is None:
            result.warnings.append("city title plate unreadable; city unknown")
            return [title_plate_overlay(plate, None, None)]

        match = match_city(line.text)
        result.city_raw, result.city_matched, result.city_score = line.text, match.matched, match.score
        log.debug("city %r -> %s (%s)", line.text, match.matched, match.score)
        if match.matched is None:
            result.warnings.append(f"city {line.text!r} matches no known city well enough (best score {match.score})")
        return [title_plate_overlay(plate, line.text, match.matched)]

    def _read_cards(self, image: Image, classification: Classification, result: ImageResult) -> list[Overlay]:
        """Fill in the market screen's item cards; returns the debug overlays for them."""
        stage = time.perf_counter()
        regions = find_cards(image, _footer_top(classification))
        crops = [card_text_crop(image, region) for region in regions]
        result.timings.segment += _ms_since(stage)
        if not regions:
            result.warnings.append("no item cards found")
            return []

        overlays = []
        for region, crop in zip(regions, crops, strict=True):
            stage = time.perf_counter()
            lines = self._engine.read_block(crop)
            result.timings.ocr += _ms_since(stage)
            card = market_card_from_lines(lines, partial=region.partial)
            log.debug("card at %s: %s -> %s", region.box, [line.text for line in lines], card)
            overlays.extend(card_overlays(region, card))
            if card is None:
                continue
            if result.screen == "purchase":
                overlays.extend(self._read_stock(image, region, card, result))
            result.cards.append(card)
        return overlays

    def _read_stock(self, image: Image, region: CardRegion, card: MarketCard, result: ImageResult) -> list[Overlay]:
        """Fill in the Purchase card's stock and sold-out status; returns the debug overlay for them."""
        strip = region.stock_strip
        if strip is None:
            card.warnings.append("stock strip cut off or icon not found; stock unknown")
            return []

        stage = time.perf_counter()
        sold_out = is_sold_out(image, strip)
        result.timings.segment += _ms_since(stage)
        card.sold_out = sold_out
        if sold_out:
            card.stock = 0
            return [stock_overlay(strip, card)]

        stage = time.perf_counter()
        line = read_stock_strip(image, strip, self._engine)
        result.timings.ocr += _ms_since(stage)
        card.stock = parse_stock(line.text) if line is not None else None
        log.debug("stock at %s: %r -> %s", strip, line.text if line else None, card.stock)
        if card.stock is None:
            seen = f"read {line.text!r}" if line is not None else "nothing read"
            card.warnings.append(f"stock strip unreadable ({seen}); stock unknown")
        elif line is not None:
            card.confidence["stock"] = line.confidence
        return [stock_overlay(strip, card)]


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


def _ms_since(start: float) -> float:
    return round((time.perf_counter() - start) * 1000, 3)
