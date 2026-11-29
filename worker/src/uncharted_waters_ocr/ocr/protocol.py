"""The OCR engine Protocol every adapter implements, and the TextLine it returns."""

from dataclasses import dataclass
from typing import Protocol

import numpy as np
import numpy.typing as npt

type Image = npt.NDArray[np.uint8]
"""A BGR image as loaded by OpenCV."""


@dataclass(frozen=True, slots=True)
class Box:
    """Axis-aligned rectangle in pixels, relative to the image it was found in.

    For OCR results that is the crop passed to the engine.
    """

    x: int
    y: int
    width: int
    height: int


@dataclass(frozen=True, slots=True)
class TextLine:
    text: str
    box: Box
    confidence: float
    """Normalised to 0-1."""


class OcrEngine(Protocol):
    """An OCR engine, built once per run and reused for every crop."""

    @property
    def name(self) -> str:
        """Engine name as given on the command line; goes into every output record."""
        ...

    def read_block(self, image: Image) -> list[TextLine]:
        """Detect and read every text line in a multi-line region, in reading order."""
        ...

    def read_line(self, image: Image, allowlist: str | None = None, white_text: bool = False) -> TextLine | None:
        """Read a crop holding a single line of text.

        Characters outside ``allowlist`` (when given) are dropped. Returns None when
        nothing is left. ``white_text`` says the text is white lettering that colourful
        parts of the background may overlap (the stock on an item's picture); an engine
        that binarises its input can keep only the white, others may ignore the hint.
        """
        ...
