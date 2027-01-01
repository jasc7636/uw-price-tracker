"""The observation processor: one media file (an image or a video) in, one result document out.
For a video, there are also pictures of the frames its readings have a place in.

Images go straight through the Pipeline. Videos (``.mp4``, ``.mov``; the server names
media files by their detected type) go through frame selection (``video``), then the
Pipeline, then merging (``merging``). The Pipeline first reads the text of all chosen
frames. Only then does it interpret them, one after the other, for which the video is
decoded once more.
"""

import logging
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from uncharted_waters_ocr import tracing
from uncharted_waters_ocr.image_text import ImageText
from uncharted_waters_ocr.merging import Frame, at, merge
from uncharted_waters_ocr.models import ImageResult
from uncharted_waters_ocr.ocr import Image
from uncharted_waters_ocr.pictures import PictureError, box_in_picture, make_picture
from uncharted_waters_ocr.result_document import ResultDocument, result_document
from uncharted_waters_ocr.rules import Rules
from uncharted_waters_ocr.video import ChosenFrame, VideoError, VideoSettings, is_video, read_frames, select_frames

log = logging.getLogger(__name__)


class ProcessingError(Exception):
    """The media file can't be processed (it can't be read or decoded); the job fails."""


@dataclass(frozen=True)
class Processed:
    """What one media file gave."""

    document: ResultDocument
    pictures: dict[int, bytes] = field(default_factory=dict)
    """A JPEG of each frame that a reading has a place in, by the frame's time (``frame_ms``), in video
    order. Empty for an image, and without a frame whose picture couldn't be made."""


class ImageReader(Protocol):
    """What the processor needs of the Pipeline."""

    @property
    def rules(self) -> Rules: ...

    def process(self, source: Path | Image, name: str | None = None) -> ImageResult: ...

    def read(self, image: Image, name: str | None = None) -> ImageText: ...

    def interpret(self, text: ImageText, image: Image) -> ImageResult: ...


class ObservationProcessor:
    """Built once with a Pipeline, then reused for every observation."""

    def __init__(self, pipeline: ImageReader, video: VideoSettings | None = None) -> None:
        self._pipeline = pipeline
        self._video = VideoSettings() if video is None else video

    def process(self, path: Path) -> Processed:
        """The result document of the image or video at ``path``, and the pictures of its frames.

        Raises ``ProcessingError`` when the file can't be read or decoded, and any other
        exception when reading it fails because of a bug. A file that shows no
        known screen isn't an error: its document has no readings and says why in its
        warnings.
        """
        start = time.perf_counter()
        if is_video(path):
            frames, pictures, warnings = self._read_video(path)
            document = merge(frames, _ms_since(start), warnings)
            shown = {place.frame_ms for reading in document.readings for place in reading.locations}
            return Processed(document, {ms: picture for ms, picture in pictures.items() if ms in shown})
        with tracing.image_span("read image"):
            image = self._pipeline.process(path)
            if image.bug is not None:
                raise image.bug
            if image.errors:
                raise ProcessingError(f"{path}: {'; '.join(image.errors)}")
        return Processed(result_document(image, _ms_since(start), self._pipeline.rules))

    def _read_video(self, path: Path) -> tuple[list[Frame], dict[int, bytes], list[str]]:
        """The document of every chosen frame of the video at ``path``, the pictures of those with
        readings by their time, and the video's warnings. The boxes are in the pixels of the pictures."""
        try:
            with tracing.span("choose frames") as choice:
                selection = select_frames(path, self._video)
                choice.set_attribute("frames", len(selection.frames))
            log.info(
                "%s: %d samples, %d still moments, %d frames to read",
                path.name,
                selection.samples,
                selection.candidates,
                len(selection.frames),
            )
            stages: list[dict[str, float]] = [{} for _ in selection.frames]
            try:
                texts = self._read_frames(path, selection.frames, stages)
                # The text of the whole video is known here, and no name in it has been matched yet.
                frames, pictures, warnings = self._interpret_frames(path, selection.frames, texts, stages)
            finally:
                for seconds in stages:
                    tracing.record_stages(seconds)
        except VideoError as exc:
            raise ProcessingError(str(exc)) from exc
        return frames, pictures, selection.warnings + warnings

    def _read_frames(
        self, path: Path, chosen: list[ChosenFrame], stages: list[dict[str, float]]
    ) -> list[ImageText]:
        """The text of each of the ``chosen`` frames of the video at ``path``. Adds the seconds that each
        took to ``stages``."""
        texts = []
        for (shown, decoded), seconds in zip(read_frames(path, chosen), stages, strict=True):
            with tracing.image_span("read frame", seconds, frame_ms=shown.ms) as reading:
                text = self._pipeline.read(decoded, name=f"{path.name}@{shown.ms}ms")
                if text.error is not None:
                    tracing.mark_failed(reading)
            texts.append(text)
        return texts

    def _interpret_frames(
        self, path: Path, chosen: list[ChosenFrame], texts: list[ImageText], stages: list[dict[str, float]]
    ) -> tuple[list[Frame], dict[int, bytes], list[str]]:
        """What ``_read_video`` returns, from the ``texts`` of the ``chosen`` frames. The warnings are those
        about frames that failed. Adds the seconds that each frame took to ``stages``.

        Only merging decides which pictures are needed. Making them all here saves decoding the
        video yet another time.
        """
        frames: list[Frame] = []
        pictures: dict[int, bytes] = {}
        warnings: list[str] = []
        for (shown, decoded), text, seconds in zip(read_frames(path, chosen), texts, stages, strict=True):
            errors = [] if text.error is None else [text.error]
            if not errors:
                with tracing.image_span("interpret frame", seconds, frame_ms=shown.ms) as interpretation:
                    image = self._pipeline.interpret(text, decoded)
                    errors = image.errors
                    if errors:
                        tracing.mark_failed(interpretation)
            if errors:  # one frame failing doesn't lose the others
                log.warning("%s at %d ms: %s", path.name, shown.ms, "; ".join(errors))
                warnings.append(at(shown.ms, "the frame couldn't be read"))
                continue
            frame = Frame(shown.ms, result_document(image, 0, self._pipeline.rules, shown.ms))
            frames.append(frame)
            for found in frame.document.readings:
                for place in found.locations:
                    place.bbox = box_in_picture(place.bbox, decoded)
            if frame.document.readings:
                try:
                    pictures[shown.ms] = make_picture(decoded)
                except PictureError as exc:  # the readings count, also without it
                    log.warning("a frame's picture can't be made", extra={"frame_ms": shown.ms, "error": str(exc)})
        return frames, pictures, warnings


def _ms_since(start: float) -> int:
    return round((time.perf_counter() - start) * 1000)
