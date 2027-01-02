"""Short screen recordings generated from the tracked test images, for the video tests.

Also writes one from the command line, e.g. for the deployment's smoke test
(``deploy/smoke_test.py --video``)::

    python tests/videos.py recording.mp4 tests/imgs/Screenshot_20250403-212831.png tests/imgs/Screenshot_20250403-212847.png

A recording shows each still for a while and scrolls from one still to the next, the
next one sliding in from below as when a list is scrolled. Nothing large is checked in:
the videos are written during the test, as MPEG-4 Part 2 in an MP4 container, which
OpenCV's bundled FFmpeg can both write and read on every platform.
"""

import sys
import weakref
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

import cv2
import numpy as np

from uncharted_waters_ocr.image_text import ImageText
from uncharted_waters_ocr.models import ImageResult
from uncharted_waters_ocr.observation import ImageReader
from uncharted_waters_ocr.ocr import Image
from uncharted_waters_ocr.rules import Rules

FPS = 8
"""Frames per second of the generated videos; above the worker's default sample rate of 4."""


@dataclass(frozen=True)
class Pause:
    """When a still is shown without motion, in milliseconds from the start."""

    start_ms: int
    end_ms: int

    def __contains__(self, ms: object) -> bool:
        return isinstance(ms, int) and self.start_ms <= ms <= self.end_ms


def read_image(path: Path) -> Image:
    # imdecode rather than imread: that fails on non-ASCII paths on Windows.
    image = cv2.imdecode(np.fromfile(path, dtype=np.uint8), cv2.IMREAD_COLOR)
    assert image is not None, path
    return cast(Image, image)


def scrolled_to_the_compass(image: Image, by: int) -> Image:
    """``snapshot_002.jpg`` with its list moved down ``by`` pixels: the row of Tea Leaves and Dye gets closer
    to the footer, whose compass stays where it is, on top of the cards."""
    top, bottom = 612, 1757
    scrolled = image.copy()
    scrolled[top : top + by] = image[top]  # the background between the header and the first row
    scrolled[top + by : bottom] = image[top : bottom - by]
    compass = np.zeros(image.shape[:2], dtype=np.uint8)
    cv2.circle(compass, (60, 1783), 61, 255, cv2.FILLED)
    scrolled[compass > 0] = image[compass > 0]
    return scrolled


def _thumb(image: Image) -> np.ndarray[Any, np.dtype[np.float32]]:
    grey = cv2.cvtColor(cv2.resize(image, (54, 117), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    return grey.astype(np.float32)


def nearest_still(frame: Image, stills: list[Image]) -> tuple[int, float]:
    """The index of the still ``frame`` shows, and how far it is from it (mean grey-level difference)."""
    distances = [float(np.abs(_thumb(frame) - _thumb(still)).mean()) for still in stills]
    best = int(np.argmin(distances))
    return best, distances[best]


def write_video(
    path: Path,
    stills: list[Image],
    still_seconds: float = 1.5,
    scroll_seconds: float = 0.75,
    fps: int = FPS,
) -> list[Pause]:
    """Write a recording of ``stills`` to ``path`` (``.mp4``); returns each still's pause.

    Every still is scaled to the first one's size. The recording starts and ends on a still.
    """
    height, width = stills[0].shape[:2]
    frames = [cast(Image, cv2.resize(s, (width, height), interpolation=cv2.INTER_AREA)) for s in stills]
    writer = cv2.VideoWriter(str(path), cv2.CAP_FFMPEG, cv2.VideoWriter.fourcc(*"mp4v"), fps, (width, height))
    assert writer.isOpened(), f"OpenCV can't write {path}"
    pauses: list[Pause] = []
    count = 0

    def write(frame: Image) -> None:
        nonlocal count
        writer.write(frame)
        count += 1

    try:
        for i, frame in enumerate(frames):
            if i > 0:
                tall = np.vstack([frames[i - 1], frame])
                steps = max(1, round(scroll_seconds * fps))
                for step in range(1, steps):
                    t = step / steps
                    offset = round(height * (3 * t * t - 2 * t * t * t))  # eased like a fling
                    write(tall[offset : offset + height])
            start = count
            for _ in range(max(1, round(still_seconds * fps))):
                write(frame)
            pauses.append(Pause(_ms(start, fps), _ms(count - 1, fps)))
    finally:
        writer.release()
    return pauses


def _ms(frame: int, fps: int) -> int:
    return round(frame * 1000 / fps)


class FrameWatch:
    """Reads frames with ``inner`` and counts, each time it is given one, how many are still in memory."""

    def __init__(self, inner: ImageReader) -> None:
        self._inner = inner
        self._given: list[weakref.ref[Image]] = []
        self.held: list[int] = []

    @property
    def rules(self) -> Rules:
        return self._inner.rules

    def _watch(self, image: Image) -> None:
        self._given.append(weakref.ref(image))
        # A crop keeps its whole frame in memory, so this also finds those that were kept.
        self.held.append(len({id(frame) for given in self._given if (frame := given()) is not None}))

    def process(self, source: Path | Image, name: str | None = None) -> ImageResult:
        raise AssertionError("the frames of a video are read and interpreted in two steps")

    def read(self, image: Image, name: str | None = None) -> ImageText:
        self._watch(image)
        return self._inner.read(image, name)

    def interpret(self, text: ImageText, image: Image, language: str | None) -> ImageResult:
        self._watch(image)
        return self._inner.interpret(text, image, language)


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(f"usage: python {sys.argv[0]} OUT.mp4 IMAGE [IMAGE ...]")
    for pause in write_video(Path(sys.argv[1]), [read_image(Path(arg)) for arg in sys.argv[2:]]):
        print(f"still from {pause.start_ms} to {pause.end_ms} ms")
