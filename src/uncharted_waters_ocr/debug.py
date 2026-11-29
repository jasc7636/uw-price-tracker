"""Debug output: annotated images written into the --debug-dir folder."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal
from pathlib import Path

import cv2

from uncharted_waters_ocr.models import MarketCard, PopupCityRow, PricedGood
from uncharted_waters_ocr.ocr import Box, Image
from uncharted_waters_ocr.screens.classifier import Classification
from uncharted_waters_ocr.screens.market import CardRegion
from uncharted_waters_ocr.screens.products_info import CityCardRegion, GoodsCell

type Colour = tuple[int, int, int]
"""BGR."""

type LineWeight = Literal["thin", "normal", "thick"]

GREEN: Colour = (0, 200, 0)
ORANGE: Colour = (0, 140, 255)
RED: Colour = (0, 0, 230)
CYAN: Colour = (230, 200, 0)
GREY: Colour = (160, 160, 160)


@dataclass(frozen=True, slots=True)
class Overlay:
    """A labelled box drawn onto the debug image."""

    box: Box
    label: str
    colour: Colour = GREEN
    line: LineWeight = "normal"
    label_below: bool = False
    """Draw the label under the box instead of above it, where it would hide other text."""


def classification_overlays(classification: Classification) -> list[Overlay]:
    """Confirmed regions in green (the active tab thicker), rejected candidates in red."""
    overlays = []
    for region in classification.regions:
        if region.label is not None:
            label = f"{region.label} (active)" if region.active else region.label
            overlays.append(Overlay(region.box, label, GREEN, line="thick" if region.active else "normal"))
        else:
            name = region.kind.replace("_", " ")
            overlays.append(Overlay(region.box, f"rejected {name}: {region.text or 'no text'}", RED))
    return overlays


def title_plate_overlay(plate: Box, raw: str | None, matched: str | None) -> Overlay:
    """The city title plate with what was read and matched: green when matched, orange otherwise."""
    if raw is None:
        return Overlay(plate, "city: unreadable", ORANGE)
    return Overlay(plate, f"city: {raw!r} -> {matched or 'no match'}", GREEN if matched else ORANGE)


def card_overlays(region: CardRegion, card: MarketCard | None) -> list[Overlay]:
    """The card box with what was read (green complete, orange partial, red dropped) and its text-area crop."""
    text_area = Overlay(region.text_area, "", CYAN, line="thin")
    if card is None:
        return [Overlay(region.box, "dropped: no name or price", RED), text_area]
    label = f"{_name(card.item_raw, card.item_matched)} {_price(card.price, card.price_pct)} w{_or_unknown(card.weight)}"
    return [Overlay(region.box, label, ORANGE if card.partial else GREEN), text_area]


def stock_overlay(strip: Box, card: MarketCard) -> Overlay:
    """The icon's stock strip with the decision: red sold out, green the stock read, orange unreadable."""
    if card.sold_out:
        return Overlay(strip, "sold out", RED, line="thin")
    return Overlay(strip, f"stock {_or_unknown(card.stock)}", ORANGE if card.stock is None else GREEN, line="thin")


def city_row_overlays(region: CityCardRegion, row: PopupCityRow | None) -> list[Overlay]:
    """The city card with its name (green complete, orange partial, red dropped) and its name line."""
    overlays = [Overlay(region.name_area, "", CYAN, line="thin")] if region.name_area is not None else []
    if row is None:
        return [Overlay(region.box, "dropped: no city name or priced goods", RED), *overlays]
    label = f"{_name(row.city_raw, row.city_matched)}: {len(row.goods)} priced"
    return [Overlay(region.box, label, ORANGE if row.partial else GREEN), *overlays]


def goods_cell_overlay(cell: GoodsCell, good: PricedGood | None) -> Overlay:
    """A goods cell with what was read (green complete, orange partial) or why it was skipped (grey)."""
    if good is None:
        return Overlay(cell.box, "no price", GREY, line="thin", label_below=True)
    label = f"{_name(good.item_raw, good.item_matched)} {_price(good.price, good.price_pct)}"
    return Overlay(cell.box, label, ORANGE if cell.partial else GREEN, label_below=True)


def _name(raw: str | None, matched: str | None) -> str:
    """The matched name, else the raw read marked with "?", else "?"."""
    return matched or (f"{raw!r}?" if raw else "?")


def _price(price: int | None, pct: int | None) -> str:
    """ "<price> (<pct>%)", with "?" for what couldn't be read."""
    return f"{_or_unknown(price)} ({_or_unknown(pct)}%)"


def _or_unknown(value: int | None) -> str:
    """The value, or "?" when it couldn't be read."""
    return "?" if value is None else str(value)


class DebugSink:
    def __init__(self, directory: Path) -> None:
        directory.mkdir(parents=True, exist_ok=True)
        self._directory = directory

    def write(self, source: Path, image: Image, overlays: Sequence[Overlay] = (), caption: str | None = None) -> Path:
        """Write an annotated copy of ``image`` named after the source file; returns the written path."""
        canvas = image.copy()
        scale = max(canvas.shape[1] / 1000, 0.4)  # text and lines readable at any resolution
        for overlay in overlays:
            _draw_overlay(canvas, overlay, scale)
        if caption:
            _draw_label(canvas, caption, (0, 0), (255, 255, 255), scale * 1.5, below=True)
        target = self._directory / f"{source.name}.png"
        ok, encoded = cv2.imencode(".png", canvas)
        if not ok:
            raise OSError(f"cannot encode debug image for {source}")
        encoded.tofile(target)
        return target


def _draw_overlay(canvas: Image, overlay: Overlay, scale: float) -> None:
    box = overlay.box
    thickness = 1 if overlay.line == "thin" else max(1, round(scale * (6 if overlay.line == "thick" else 3)))
    cv2.rectangle(canvas, (box.x, box.y), (box.x + box.width, box.y + box.height), overlay.colour, thickness)
    if not overlay.label:
        return
    if overlay.label_below:
        _draw_label(canvas, overlay.label, (box.x, box.y + box.height), overlay.colour, scale, below=True)
    else:
        _draw_label(canvas, overlay.label, (box.x, box.y), overlay.colour, scale, below=box.y < 40 * scale)


def _draw_label(canvas: Image, text: str, origin: tuple[int, int], colour: Colour, scale: float, below: bool) -> None:
    """Text on a dark background, just above ``origin`` (or just below it with ``below``)."""
    font, font_scale, thickness = cv2.FONT_HERSHEY_SIMPLEX, scale, max(1, round(scale * 2))
    (w, h), baseline = cv2.getTextSize(text, font, font_scale, thickness)
    pad = max(2, round(4 * scale))
    x = min(max(origin[0], 0), max(canvas.shape[1] - w - 2 * pad, 0))
    top = origin[1] if below else origin[1] - h - baseline - 2 * pad
    top = max(top, 0)
    cv2.rectangle(canvas, (x, top), (x + w + 2 * pad, top + h + baseline + 2 * pad), (0, 0, 0), cv2.FILLED)
    cv2.putText(canvas, text, (x + pad, top + pad + h), font, font_scale, colour, thickness, cv2.LINE_AA)
