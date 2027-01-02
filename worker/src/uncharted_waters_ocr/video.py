"""Video decoding and frame selection: which frames of a screen recording get OCR.

OpenCV's bundled FFmpeg decodes the video (H.264 and HEVC, in MP4 and MOV) and applies
its rotation metadata. Two checks run side by side. Each has its own rate, and a sample is
the frame shown at that moment, so a still moment of a variable-frame-rate recording, which
may hold one frame for seconds, is sampled as often as any other.

- **Still moments,** at ``VIDEO_SAMPLE_FPS``: a sample is **stable** when its downscaled
  grayscale image barely differs from the previous sample's. It gets OCR only if it clearly
  differs from the last frame that got OCR.
- **Scrolling,** at ``VIDEO_SCROLL_FPS``: how far the list moved since the previous sample is
  measured on a narrow strip from the middle of the picture. A frame gets OCR when the list
  has moved by about a quarter of its height since the last one that did. When scrolling
  starts from a view that hasn't been read, so does the last frame before it moved. A change
  that isn't a clear vertical shift isn't scrolling.

Above ``VIDEO_MAX_OCR_FRAMES``, the frames that differ most from each other are kept,
and the observation gets a warning.

Two images differ by the share of thumbnail pixels whose grey level changed noticeably.
Small changes (a timer ticking) don't count, a list scrolled by a single row does. The
selection runs on thumbnails and strips only; ``read_frames`` decodes the video again and returns
the chosen frames one by one, so that only the frames the caller keeps are held in full size. It is
called once, or twice for a recording whose language isn't clear soon enough.
"""

import math
import os
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, cast

import cv2
import numpy as np

from uncharted_waters_ocr.ocr import Image

VIDEO_SUFFIXES = frozenset({".mp4", ".mov"})
"""File extensions of videos; the server names media files by their detected type."""

DEFAULT_SAMPLE_FPS = 4.0
MAX_SAMPLE_FPS = 60.0
"""Phones record screens at up to 60 frames per second; sampling faster compares nothing new."""
DEFAULT_SCROLL_FPS = 10.0
"""From 6 on, the example recordings gave the same goods as with every frame. 10 leaves room for
scrolling faster than in them."""
DEFAULT_MAX_OCR_FRAMES = 300

THUMBNAIL_WIDTH = 96
"""Width in pixels of the grayscale thumbnails frames are compared on."""
CHANGE_LEVEL = 24
"""A thumbnail pixel changed when its grey level (0-255) moved by more than this."""
STABLE_MAX_CHANGE = 0.010
"""A sample is stable when less than this share of its pixels changed since the previous one."""
NEW_MIN_CHANGE = 0.015
"""A stable sample is new when more than this share changed since the last one read.

Measured on the tracked screenshots: a ticking timer changes 0.4 % of the pixels, a list
scrolled by one row of cards 3.6 % (two rows 2.6 %), a list creeping by 5 pixels 7.9 %;
JPEG noise and the generated test videos' compression change none."""

STRIP_TOP, STRIP_BOTTOM = 0.22, 0.78
STRIP_LEFT, STRIP_RIGHT = 0.30, 0.95
"""The part of the picture that scrolling is measured on, as shares of its height and width. It lies
within the lists of the market and of Products Info, right of most pictures of cities."""
STRIP_SIZE = (80, 610)
"""The strip's width and height in pixels. It is kept much finer in height than the thumbnails: the
cards of a list look alike, and on those the shift was often wrong by whole cards."""
MAX_SHIFT = 200
"""The furthest shift between two samples that is found, in rows of the strip: 18 % of the picture's height."""
SCROLL_MIN_SIMILARITY = 0.9
"""From here on, two strips show the same content, shifted. In the recordings of ten languages, scrolled
lists have at least 0.98, apart from a few with 0.92 to 0.96."""
UNMOVED_MAX_DIFFERENCE = 1.5
"""Two strips whose grey levels differ by less than this on average show the same, unmoved. Scrolled by a
single row, lists differed by at least 2.4. In a plain picture, every shift would fit as well as none."""
MIN_CONTRAST = 4.0
"""Below this standard deviation of the grey levels within its columns, a strip is too plain from top to
bottom to tell a shift. Scrolled lists had at least 12."""
READ_EVERY = STRIP_SIZE[1] // 4
"""How far the list moves between two frames that are read, in rows of the strip: a quarter of its height."""

Thumbnail = np.ndarray[Any, np.dtype[np.int16]]
Strip = np.ndarray[Any, np.dtype[np.uint8]]


class VideoError(Exception):
    """The file can't be opened or decoded as a video."""


@dataclass(frozen=True)
class VideoSettings:
    """How a video's frames are chosen for OCR."""

    sample_fps: float = DEFAULT_SAMPLE_FPS
    """How often per second still moments are looked for (``VIDEO_SAMPLE_FPS``)."""
    scroll_fps: float = DEFAULT_SCROLL_FPS
    """How often per second it is measured how far a list was scrolled (``VIDEO_SCROLL_FPS``)."""
    max_ocr_frames: int = DEFAULT_MAX_OCR_FRAMES
    """Most frames per video that get OCR (``VIDEO_MAX_OCR_FRAMES``)."""

    def __post_init__(self) -> None:
        for variable, fps in (("VIDEO_SAMPLE_FPS", self.sample_fps), ("VIDEO_SCROLL_FPS", self.scroll_fps)):
            if not (math.isfinite(fps) and 0 < fps <= MAX_SAMPLE_FPS):
                raise ValueError(f"{variable} must be above 0 and at most {MAX_SAMPLE_FPS:g}, not {fps}")
        if self.max_ocr_frames < 1:
            raise ValueError(f"VIDEO_MAX_OCR_FRAMES must be at least 1, not {self.max_ocr_frames}")


def video_settings_from_environment() -> VideoSettings:
    """``VIDEO_SAMPLE_FPS`` (default 4), ``VIDEO_SCROLL_FPS`` (default 10) and ``VIDEO_MAX_OCR_FRAMES`` (default 300).

    Raises ``ValueError`` naming the variable when one is set to something invalid.
    """
    frames_text = os.environ.get("VIDEO_MAX_OCR_FRAMES", "").strip()
    try:
        frames = int(frames_text) if frames_text else DEFAULT_MAX_OCR_FRAMES
    except ValueError:
        raise ValueError(f"VIDEO_MAX_OCR_FRAMES must be a whole number, not {frames_text!r}") from None
    return VideoSettings(
        sample_fps=_rate_from_environment("VIDEO_SAMPLE_FPS", DEFAULT_SAMPLE_FPS),
        scroll_fps=_rate_from_environment("VIDEO_SCROLL_FPS", DEFAULT_SCROLL_FPS),
        max_ocr_frames=frames,
    )


def _rate_from_environment(variable: str, default: float) -> float:
    text = os.environ.get(variable, "").strip()
    try:
        return float(text) if text else default
    except ValueError:
        raise ValueError(f"{variable} must be a number, not {text!r}") from None


def is_video(path: Path) -> bool:
    """Whether the media file at ``path`` is a video, by its extension."""
    return path.suffix.lower() in VIDEO_SUFFIXES


@dataclass(frozen=True)
class ChosenFrame:
    """A frame chosen for OCR."""

    index: int
    """Its position among the video's decoded frames, counted from 0."""
    ms: int
    """When it's first shown, in milliseconds from the start."""


@dataclass
class Selection:
    """The frames of a video that get OCR, in video order."""

    frames: list[ChosenFrame]
    candidates: int
    """How many frames were worth reading; more than ``frames`` when the cap applied."""
    scrolled: int
    """How many of the candidates were found while a list was scrolled, and not in a still moment."""
    samples: int
    """How many samples were compared, of both checks."""
    warnings: list[str] = field(default_factory=list)


def select_frames(path: Path, settings: VideoSettings) -> Selection:
    """Choose the frames of the video at ``path`` that get OCR. Raises ``VideoError``."""
    choice = _Choice()
    samples = 0
    for frame, image, for_stills, for_scrolling in _samples(path, settings.sample_fps, settings.scroll_fps):
        samples += for_stills + for_scrolling
        thumb = _thumbnail(image)
        if for_stills:
            choice.look_for_a_still_moment(frame, thumb)
        if for_scrolling:
            choice.follow_the_list(frame, thumb, image)
    if samples == 0:
        raise VideoError(f"{path}: no frame could be decoded")
    candidates = choice.candidates
    selection = Selection([frame for frame, _ in candidates], len(candidates), choice.scrolled, samples)
    if len(candidates) > settings.max_ocr_frames:
        kept = _most_different([thumb for _, thumb in candidates], settings.max_ocr_frames)
        selection.frames = [candidates[i][0] for i in kept]
        selection.warnings.append(
            f"the video has {len(candidates)} frames that show something new; only the {settings.max_ocr_frames} that "
            "differ most from each other were read (VIDEO_MAX_OCR_FRAMES)"
        )
    if not candidates:
        selection.warnings.append("the video has no frame to read: the picture never stands still, and no list is scrolled")
    return selection


@dataclass(frozen=True)
class _ScrollSample:
    """A sample of the second check."""

    frame: ChosenFrame
    thumb: Thumbnail
    strip: Strip


class _Choice:
    """The frames of one video that are worth reading, found by the two checks side by side.

    They share what was read last, so that neither reads what the other one just has.
    """

    def __init__(self) -> None:
        self.candidates: list[tuple[ChosenFrame, Thumbnail]] = []
        """In video order, each once."""
        self.scrolled = 0
        """How many of them the second check found."""
        self._moved = math.inf
        """How far the list was scrolled since it was last read, in rows of the strip, up and down added up.
        Infinite while nothing of the current view has been read."""
        self._last_still_thumb: Thumbnail | None = None
        """That of the previous sample of the first check."""
        self._last_scroll_sample: _ScrollSample | None = None

    def look_for_a_still_moment(self, frame: ChosenFrame, thumb: Thumbnail) -> None:
        """The first check, for its next sample."""
        before, self._last_still_thumb = self._last_still_thumb, thumb
        if before is None or _change(thumb, before) >= STABLE_MAX_CHANGE:
            return
        if not self.candidates or _change(thumb, self.candidates[-1][1]) > NEW_MIN_CHANGE:
            self._read(frame, thumb)
        elif math.isinf(self._moved):  # back at the view that was read last
            self._moved = 0.0

    def follow_the_list(self, frame: ChosenFrame, thumb: Thumbnail, image: Image) -> None:
        """The second check, for its next sample."""
        before = self._last_scroll_sample
        if before is not None and before.frame.index == frame.index:
            return
        sample = self._last_scroll_sample = _ScrollSample(frame, thumb, _strip(image))
        if before is None:
            return
        shift = _shift(before.strip, sample.strip)
        if shift is None:
            self._moved = math.inf
        elif shift != 0:
            if math.isinf(self._moved):
                # The frame before, since what lies at the edge of the list is about to leave it.
                self.scrolled += self._read(before.frame, before.thumb)
            self._moved += abs(shift)
            if self._moved >= READ_EVERY:
                self.scrolled += self._read(frame, thumb)

    def _read(self, frame: ChosenFrame, thumb: Thumbnail) -> bool:
        """Have ``frame`` read. False when it already was: both checks can come across it."""
        self._moved = 0.0
        if self.candidates and self.candidates[-1][0].index == frame.index:
            return False
        self.candidates.append((frame, thumb))
        return True


def read_frames(path: Path, frames: list[ChosenFrame]) -> Iterator[tuple[ChosenFrame, Image]]:
    """Decode the video at ``path`` again and yield each of ``frames`` (in video order) with its image."""
    wanted = {frame.index: frame for frame in frames}
    if not wanted:
        return
    last = max(wanted)
    with _opened(path) as capture:
        index = 0
        while index <= last and capture.grab():
            if index in wanted:
                yield wanted[index], _retrieve(capture, path, index)
            index += 1
    if index <= last:
        raise VideoError(f"{path}: the video ended before frame {last}")


@contextmanager
def _opened(path: Path) -> Iterator[cv2.VideoCapture]:
    """A ``cv2.VideoCapture`` of ``path`` with FFmpeg, released on exit."""
    capture = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG)
    try:
        if not capture.isOpened():
            raise VideoError(f"{path}: can't be opened as a video")
        yield capture
    finally:
        capture.release()


def _retrieve(capture: cv2.VideoCapture, path: Path, index: int) -> Image:
    """The image of the frame just grabbed, the ``index``-th."""
    ok, image = capture.retrieve()
    if not ok:
        raise VideoError(f"{path}: frame {index} can't be decoded")
    return cast(Image, image)


def _samples(path: Path, sample_fps: float, scroll_fps: float) -> Iterator[tuple[ChosenFrame, Image, bool, bool]]:
    """The frame shown at every 1/``sample_fps`` and every 1/``scroll_fps`` seconds from the first frame,
    with its image, and for which of the two it is.

    Every frame is decoded, since the one shown at a sample time is only known once the
    next frame's time is. A frame shown at several sample times is yielded each time.
    """
    # Counted, and not added up, so that the two stay together where their times are the same.
    still, scroll = 0, 0
    with _opened(path) as capture:
        frame_ms = 1000.0 / (capture.get(cv2.CAP_PROP_FPS) or 30.0)
        shown: tuple[ChosenFrame, Image] | None = None
        start: float | None = None
        last_ms = -1.0
        index = 0

        def due(until: float) -> Iterator[tuple[ChosenFrame, Image, bool, bool]]:
            """``shown`` at each sample time before ``until``."""
            nonlocal still, scroll
            while shown is not None:
                next_still, next_scroll = still * 1000.0 / sample_fps, scroll * 1000.0 / scroll_fps
                if min(next_still, next_scroll) >= until:
                    return
                for_stills, for_scrolling = next_still <= next_scroll, next_scroll <= next_still
                still += for_stills
                scroll += for_scrolling
                yield *shown, for_stills, for_scrolling

        while capture.grab():
            ms = capture.get(cv2.CAP_PROP_POS_MSEC)
            if not ms > last_ms:  # no usable timestamps: assume a constant frame rate
                ms = last_ms + frame_ms if index else 0.0
            if start is None:
                start = ms
            yield from due(ms - start)  # the previous frame is shown until this one is
            shown = ChosenFrame(index, max(0, round(ms - start))), _retrieve(capture, path, index)
            last_ms = ms
            index += 1
        yield from due(math.nextafter(last_ms - (start or 0.0), math.inf))


def _thumbnail(image: Image) -> Thumbnail:
    height, width = image.shape[:2]
    size = (THUMBNAIL_WIDTH, max(1, round(height * THUMBNAIL_WIDTH / width)))
    grey = cv2.cvtColor(cv2.resize(image, size, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    return grey.astype(np.int16)


def _strip(image: Image) -> Strip:
    """The part of ``image`` that scrolling is measured on."""
    height, width = image.shape[:2]
    part = image[
        round(STRIP_TOP * height) : round(STRIP_BOTTOM * height), round(STRIP_LEFT * width) : round(STRIP_RIGHT * width)
    ]
    return cast(Strip, cv2.cvtColor(cv2.resize(part, STRIP_SIZE, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY))


def _shift(before: Strip, after: Strip) -> int | None:
    """How many rows the content moved up from ``before`` to ``after`` (negative: down), or None when
    ``after`` doesn't show the same content, so that it wasn't scrolled."""
    if cv2.absdiff(before, after).mean() < UNMOVED_MAX_DIFFERENCE:
        return 0
    middle = before[MAX_SHIFT:-MAX_SHIFT]  # stays in view however far it moves
    if (middle - middle.mean(axis=0)).std() < MIN_CONTRAST:
        return None
    similarity = cv2.matchTemplate(after, middle, cv2.TM_CCOEFF_NORMED).ravel()
    best = int(np.argmax(similarity))
    return MAX_SHIFT - best if similarity[best] > SCROLL_MIN_SIMILARITY else None


def _change(a: Thumbnail, b: Thumbnail) -> float:
    """The share of pixels whose grey level differs by more than ``CHANGE_LEVEL``."""
    if a.shape != b.shape:
        return 1.0
    return float(_changed(a, b).mean())


def _changed(a: Thumbnail, b: Thumbnail) -> np.ndarray[Any, np.dtype[np.bool_]]:
    """Which pixels' grey levels differ by more than ``CHANGE_LEVEL`` (``b`` may be broadcast)."""
    return np.abs(a - b) > CHANGE_LEVEL


def _most_different(thumbs: list[Thumbnail], count: int) -> list[int]:
    """Indexes (in order) of ``count`` thumbnails that differ most from each other.

    Greedy farthest-point choice: the first frame, then again and again the frame whose
    change from the nearest one kept is largest. A frame is kept once at most, even when
    the others equal frames already kept.
    """
    flat = np.stack([t.ravel() for t in thumbs])
    kept = [0]
    nearest = _changed(flat, flat[0]).mean(axis=1)
    while len(kept) < count:
        nearest[kept] = -1.0
        best = int(np.argmax(nearest))
        kept.append(best)
        nearest = np.minimum(nearest, _changed(flat, flat[best]).mean(axis=1))
    return sorted(kept)
