"""Debug output: annotated images written into the --debug-dir folder."""

from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import cv2

from uncharted_waters_ocr.ocr import Box, Image
from uncharted_waters_ocr.screens.classifier import Classification

type Colour = tuple[int, int, int]
"""BGR."""

GREEN: Colour = (0, 200, 0)
ORANGE: Colour = (0, 140, 255)
RED: Colour = (0, 0, 230)


@dataclass(frozen=True, slots=True)
class Overlay:
    """A labelled box drawn onto the debug image."""

    box: Box
    label: str
    colour: Colour = GREEN
    thick: bool = False


def classification_overlays(classification: Classification) -> list[Overlay]:
    """Confirmed regions in green (the active tab thicker), rejected candidates in red."""
    overlays = []
    for region in classification.regions:
        if region.label is not None:
            label = f"{region.label} (active)" if region.active else region.label
            overlays.append(Overlay(region.box, label, GREEN, thick=region.active))
        else:
            name = region.kind.replace("_", " ")
            overlays.append(Overlay(region.box, f"rejected {name}: {region.text or 'no text'}", RED))
    return overlays


def title_plate_overlay(plate: Box, raw: str | None, matched: str | None) -> Overlay:
    """The city title plate with what was read and matched: green when matched, orange otherwise."""
    if raw is None:
        return Overlay(plate, "city: unreadable", ORANGE)
    return Overlay(plate, f"city: {raw!r} -> {matched or 'no match'}", GREEN if matched else ORANGE)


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
    thickness = max(1, round(scale * (6 if overlay.thick else 3)))
    cv2.rectangle(canvas, (box.x, box.y), (box.x + box.width, box.y + box.height), overlay.colour, thickness)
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
