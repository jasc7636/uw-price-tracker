"""Pictures of a recording's frames: small JPEGs that the web app shows instead of the video.

Text must stay readable on them, but the OCR never reads them: it gets the full-size frames.
So the boxes it finds are converted to the pixels of the picture.
"""

import contextlib
import os
import secrets
from pathlib import Path

import cv2

from uncharted_waters_ocr.models import BBox
from uncharted_waters_ocr.ocr import Image

MAX_SHORTER_SIDE = 720
"""In pixels. With ``JPEG_QUALITY``, it gives about 100 KB per picture of a phone's screen. At
about 400 pixels, small numbers were hard to read."""
JPEG_QUALITY = 60

TEMP_DIR = ".tmp"
"""The media folder's subfolder for files that are being written. The server creates it and removes
old files with the extension ``TEMP_SUFFIX`` from it."""
TEMP_SUFFIX = ".part"


class PictureError(Exception):
    """A picture can't be made or saved."""


def make_picture(frame: Image) -> bytes:
    """``frame`` as a JPEG, made smaller if it is larger than a picture may be.

    Raises ``PictureError`` when it can't be encoded.
    """
    scale, width, height = _picture_size(frame)
    try:
        if scale < 1:
            # Averages the pixels, so that text stays readable.
            frame = cv2.resize(frame, (width, height), interpolation=cv2.INTER_AREA)  # type: ignore[assignment]
        ok, encoded = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, JPEG_QUALITY])
    except (cv2.error, MemoryError) as exc:
        raise PictureError(str(exc)) from exc
    if not ok:
        raise PictureError("the frame can't be encoded as a JPEG")
    return encoded.tobytes()


def box_in_picture(box: BBox, frame: Image) -> BBox:
    """Where ``box``, in the pixels of ``frame``, is in the frame's picture: in whole pixels, and inside it."""
    scale, width, height = _picture_size(frame)
    if scale == 1:
        return box
    x, y, w, h = box
    left, right = (min(round(edge * scale), width) for edge in (x, x + w))
    top, bottom = (min(round(edge * scale), height) for edge in (y, y + h))
    return (left, top, right - left, bottom - top)


def _picture_size(frame: Image) -> tuple[float, int, int]:
    """By how much the picture of ``frame`` is smaller (1: it isn't), and its width and height."""
    height, width = frame.shape[:2]
    scale = min(1, MAX_SHORTER_SIDE / min(width, height))
    return scale, round(width * scale), round(height * scale)


def picture_path(recording: Path, frame_ms: int) -> Path:
    """Where the picture of the frame at ``frame_ms`` lives: next to the recording, which is named
    after its observation. The server builds the same name."""
    return recording.with_name(f"{recording.stem}_{frame_ms}ms.jpg")


def saved_pictures(recording: Path) -> list[Path]:
    """The pictures that are next to the recording."""
    return list(recording.parent.glob(f"{recording.stem}_*ms.jpg"))


def save_picture(picture: bytes, path: Path, media_dir: Path) -> None:
    """Put ``picture`` at ``path``, whole or not at all, in place of a file that is there already.

    Raises ``PictureError`` when that fails, also when the folder of ``path`` is missing: its
    alliance was deleted then, and the folder must not come back.
    """
    temporary = media_dir / TEMP_DIR / f"{secrets.token_hex(16)}{TEMP_SUFFIX}"
    try:
        # The same permissions as the uploaded files.
        with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o640), "wb") as file:
            file.write(picture)
            file.flush()
            os.fsync(file.fileno())
        temporary.replace(path)
    except OSError as exc:
        with contextlib.suppress(OSError):
            temporary.unlink(missing_ok=True)
        raise PictureError(str(exc)) from exc
