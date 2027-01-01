"""Video decoding and frame selection: which frames of a screen recording get OCR.

OpenCV's bundled FFmpeg decodes the video (H.264 and HEVC, in MP4 and MOV) and applies
its rotation metadata. Frames are sampled at ``VIDEO_SAMPLE_FPS``: a sample is the frame
shown at that moment, so a still moment of a variable-frame-rate recording, which may
hold one frame for seconds, is sampled as often as any other.

1. A sample is **stable** when its downscaled grayscale image barely differs from the
   previous sample's.
2. A stable sample gets OCR only if it clearly differs from the last one that got OCR.
3. Above ``VIDEO_MAX_OCR_FRAMES``, the frames that differ most from each other are kept,
   and the observation gets a warning.

Two images differ by the share of thumbnail pixels whose grey level changed noticeably.
Small changes (a timer ticking) don't count, a list scrolled by a single row does. The
selection runs on thumbnails only; ``read_frames`` decodes the video again and returns the
chosen frames one by one, so that only the frames the caller keeps are held in full size. It is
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

Thumbnail = np.ndarray[Any, np.dtype[np.int16]]


class VideoError(Exception):
    """The file can't be opened or decoded as a video."""


@dataclass(frozen=True)
class VideoSettings:
    """How a video's frames are chosen for OCR."""

    sample_fps: float = DEFAULT_SAMPLE_FPS
    """Rate at which frames are decoded and compared (``VIDEO_SAMPLE_FPS``)."""
    max_ocr_frames: int = DEFAULT_MAX_OCR_FRAMES
    """Most frames per video that get OCR (``VIDEO_MAX_OCR_FRAMES``)."""

    def __post_init__(self) -> None:
        if not (math.isfinite(self.sample_fps) and 0 < self.sample_fps <= MAX_SAMPLE_FPS):
            raise ValueError(f"VIDEO_SAMPLE_FPS must be above 0 and at most {MAX_SAMPLE_FPS:g}, not {self.sample_fps}")
        if self.max_ocr_frames < 1:
            raise ValueError(f"VIDEO_MAX_OCR_FRAMES must be at least 1, not {self.max_ocr_frames}")


def video_settings_from_environment() -> VideoSettings:
    """``VIDEO_SAMPLE_FPS`` (default 4) and ``VIDEO_MAX_OCR_FRAMES`` (default 300).

    Raises ``ValueError`` naming the variable when one is set to something invalid.
    """
    fps_text = os.environ.get("VIDEO_SAMPLE_FPS", "").strip()
    frames_text = os.environ.get("VIDEO_MAX_OCR_FRAMES", "").strip()
    try:
        fps = float(fps_text) if fps_text else DEFAULT_SAMPLE_FPS
    except ValueError:
        raise ValueError(f"VIDEO_SAMPLE_FPS must be a number, not {fps_text!r}") from None
    try:
        frames = int(frames_text) if frames_text else DEFAULT_MAX_OCR_FRAMES
    except ValueError:
        raise ValueError(f"VIDEO_MAX_OCR_FRAMES must be a whole number, not {frames_text!r}") from None
    return VideoSettings(sample_fps=fps, max_ocr_frames=frames)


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
    """How many stable, new frames were found; more than ``frames`` when the cap applied."""
    samples: int
    """How many samples were compared."""
    warnings: list[str] = field(default_factory=list)


def select_frames(path: Path, settings: VideoSettings) -> Selection:
    """Choose the frames of the video at ``path`` that get OCR. Raises ``VideoError``."""
    candidates: list[tuple[ChosenFrame, Thumbnail]] = []
    previous: Thumbnail | None = None
    last_read: Thumbnail | None = None
    samples = 0
    for frame, image in _samples(path, settings.sample_fps):
        samples += 1
        thumb = _thumbnail(image)
        stable = previous is not None and _change(thumb, previous) < STABLE_MAX_CHANGE
        if stable and (last_read is None or _change(thumb, last_read) > NEW_MIN_CHANGE):
            if not candidates or candidates[-1][0].index != frame.index:
                candidates.append((frame, thumb))
                last_read = thumb
        previous = thumb
    if samples == 0:
        raise VideoError(f"{path}: no frame could be decoded")
    selection = Selection([frame for frame, _ in candidates], len(candidates), samples)
    if len(candidates) > settings.max_ocr_frames:
        kept = _most_different([thumb for _, thumb in candidates], settings.max_ocr_frames)
        selection.frames = [candidates[i][0] for i in kept]
        selection.warnings.append(
            f"the video has {len(candidates)} still moments; only the {settings.max_ocr_frames} that differ most "
            "from each other were read (VIDEO_MAX_OCR_FRAMES)"
        )
    if not candidates:
        selection.warnings.append("the video has no still moment to read")
    return selection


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


def _samples(path: Path, fps: float) -> Iterator[tuple[ChosenFrame, Image]]:
    """The frame shown at every 1/``fps`` seconds from the first frame, with its image.

    Every frame is decoded, since the one shown at a sample time is only known once the
    next frame's time is. A frame shown at several sample times is yielded each time.
    """
    step = 1000.0 / fps
    with _opened(path) as capture:
        frame_ms = 1000.0 / (capture.get(cv2.CAP_PROP_FPS) or 30.0)
        shown: tuple[ChosenFrame, Image] | None = None
        start: float | None = None
        last_ms = -1.0
        next_sample = 0.0
        index = 0
        while capture.grab():
            ms = capture.get(cv2.CAP_PROP_POS_MSEC)
            if not ms > last_ms:  # no usable timestamps: assume a constant frame rate
                ms = last_ms + frame_ms if index else 0.0
            if start is None:
                start = ms
            # The previous frame is shown at every sample time before this one's.
            while shown is not None and next_sample < ms - start:
                yield shown
                next_sample += step
            shown = ChosenFrame(index, max(0, round(ms - start))), _retrieve(capture, path, index)
            last_ms = ms
            index += 1
        if shown is not None and next_sample <= last_ms - (start or 0.0):
            yield shown


def _thumbnail(image: Image) -> Thumbnail:
    height, width = image.shape[:2]
    size = (THUMBNAIL_WIDTH, max(1, round(height * THUMBNAIL_WIDTH / width)))
    grey = cv2.cvtColor(cv2.resize(image, size, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    return grey.astype(np.int16)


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
