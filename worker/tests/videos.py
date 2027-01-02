"""Short screen recordings generated from the tracked test images, for the video tests.

Also writes one from the command line, e.g. for the deployment's smoke test
(``deploy/smoke_test.py --video``)::

    python tests/videos.py recording.mp4 tests/imgs/Screenshot_20250403-212831.png tests/imgs/Screenshot_20250403-212847.png

A recording shows each still for a while, and the next one then slides in from the right. That
is a change of the screen and not scrolling, so nothing is read in between. ``write_scrolling``
makes recordings in which a list is scrolled. None of these is checked in:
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

IMGS = Path(__file__).parent / "imgs"

FPS = 8
"""Frames per second of the videos of stills; above the worker's default sample rate for still moments."""
SCROLLING_FPS = 20
"""Frames per second of the videos in which a list is scrolled; above the worker's default rate for scrolling."""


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


@dataclass(frozen=True)
class ScrollingList:
    """A screen with a list that can be scrolled."""

    screen: Image
    """With the list in any position."""
    content: Image
    """The whole list, as wide as the screen."""
    top: int
    """Where the visible part of the list starts on the screen."""
    visible: int
    """Height of the visible part."""
    on_top: np.ndarray[Any, np.dtype[np.bool_]]
    """Which pixels of the screen lie on top of the list."""

    @property
    def end(self) -> int:
        """How far it can be scrolled, in pixels."""
        return int(self.content.shape[0]) - self.visible

    def scrolled(self, by: int) -> Image:
        """The screen with the list scrolled down ``by`` pixels from its beginning."""
        image = self.screen.copy()
        image[self.top : self.top + self.visible] = self.content[by : by + self.visible]
        image[self.on_top] = self.screen[self.on_top]
        return image


def products_info_list() -> ScrollingList:
    """Turkish Products Info with eight collapsed cities: Rio de Janeiro, Luanda, Lisbon and Seville, then Edo,
    Boston, Nassau and Panama City. The ornament of the title bar reaches over the list."""
    top, bottom, left, right = 450, 1711, 44, 960
    first = read_image(IMGS / "turkish_products_info.jpg")
    second = read_image(IMGS / "turkish_products_info_building.jpg")
    cards = [first[533 : 533 + 4 * 270], second[559 : 559 + 4 * 270]]  # with half a gap above and below each
    content = np.vstack(cards)
    content[:, :left] = first[1000, :left]  # the frame of the popup, and what is next to it
    content[:, right:] = first[1000, right:]
    on_top = np.zeros(first.shape[:2], dtype=np.bool_)
    ornament = (slice(top, 490), slice(740, 964))
    golden = [cv2.cvtColor(image[ornament], cv2.COLOR_BGR2HSV)[:, :, 1] > 110 for image in (first, second)]
    both = (golden[0] & golden[1]).astype(np.uint8)
    on_top[ornament] = cv2.morphologyEx(both, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8)) > 0
    return ScrollingList(first, content, top, bottom - top, on_top)


def boston_list() -> ScrollingList:
    """Boston's Purchase tab with all its 15 goods, from the two screenshots of it."""
    top, bottom, row = 745, 2160, 236
    first = read_image(IMGS / "Screenshot_20250403-212831.png")
    second = read_image(IMGS / "Screenshot_20250403-212847.png")
    content = np.vstack([first[750 : 750 + 2 * row], second[754:bottom]])  # the second starts with the third row
    return ScrollingList(first, content, top, bottom - top, np.zeros(first.shape[:2], dtype=np.bool_))


def cape_town_list() -> ScrollingList:
    """Cape Town's Sell tab, as in its screenshot, with room below the last row."""
    top, bottom, room = 712, 2130, 236
    image = read_image(IMGS / "Screenshot_20251103-174706.png")
    below = np.repeat(image[top : top + 1], room, axis=0)  # the background above the first row
    content = np.vstack([image[top:bottom], below])
    return ScrollingList(image, content, top, bottom - top, np.zeros(image.shape[:2], dtype=np.bool_))


def steadily(start: int, end: int, seconds: float) -> list[int]:
    """Where a list is in each frame while it is scrolled from ``start`` to ``end``, both included."""
    return [round(at) for at in np.linspace(start, end, round(seconds * SCROLLING_FPS) + 1)]


def write_scrolling(path: Path, scrolling: ScrollingList, positions: list[int]) -> None:
    """Write a recording to ``path`` (``.mp4``) with one frame per position of the list."""
    write_frames(path, [scrolling.scrolled(position) for position in positions])


def write_frames(path: Path, frames: list[Image], fps: int = SCROLLING_FPS) -> None:
    """Write a recording of ``frames``, which all have the same size, to ``path`` (``.mp4``)."""
    height, width = frames[0].shape[:2]
    writer = cv2.VideoWriter(str(path), cv2.CAP_FFMPEG, cv2.VideoWriter.fourcc(*"mp4v"), fps, (width, height))
    assert writer.isOpened(), f"OpenCV can't write {path}"
    try:
        for frame in frames:
            writer.write(frame)
    finally:
        writer.release()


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
    change_seconds: float = 0.75,
    fps: int = FPS,
) -> list[Pause]:
    """Write a recording of ``stills`` to ``path`` (``.mp4``); returns each still's pause.

    Every still is scaled to the first one's size. The recording starts and ends on a still.
    """
    height, width = stills[0].shape[:2]
    frames = [cast(Image, cv2.resize(s, (width, height), interpolation=cv2.INTER_AREA)) for s in stills]
    written: list[Image] = []
    pauses: list[Pause] = []
    for i, frame in enumerate(frames):
        if i > 0:
            wide = np.hstack([frames[i - 1], frame])
            steps = max(1, round(change_seconds * fps))
            for step in range(1, steps):
                t = step / steps
                offset = round(width * (3 * t * t - 2 * t * t * t))  # slower at both ends
                written.append(wide[:, offset : offset + width].copy())
        start = len(written)
        written += [frame] * max(1, round(still_seconds * fps))
        pauses.append(Pause(_ms(start, fps), _ms(len(written) - 1, fps)))
    write_frames(path, written, fps)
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
