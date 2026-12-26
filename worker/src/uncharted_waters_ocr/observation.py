"""The observation processor: one media file (an image or a video) in, one result document out.

Images go straight through the Pipeline. Videos (``.mp4``, ``.mov``; the server names
media files by their detected type) go through frame selection (``video``), then the
Pipeline per chosen frame, then merging (``merging``).
"""

import logging
import time
from pathlib import Path
from typing import Protocol

from uncharted_waters_ocr import tracing
from uncharted_waters_ocr.merging import Frame, at, merge
from uncharted_waters_ocr.models import ImageResult
from uncharted_waters_ocr.ocr import Image
from uncharted_waters_ocr.result_document import ResultDocument, result_document
from uncharted_waters_ocr.rules import Rules
from uncharted_waters_ocr.video import VideoError, VideoSettings, is_video, read_frames, select_frames

log = logging.getLogger(__name__)


class ProcessingError(Exception):
    """The media file can't be processed (it can't be read or decoded); the job fails."""


class ImageReader(Protocol):
    """What the processor needs of the Pipeline."""

    @property
    def rules(self) -> Rules: ...

    def process(self, source: Path | Image, name: str | None = None) -> ImageResult: ...


class ObservationProcessor:
    """Built once with a Pipeline, then reused for every observation."""

    def __init__(self, pipeline: ImageReader, video: VideoSettings | None = None) -> None:
        self._pipeline = pipeline
        self._video = VideoSettings() if video is None else video

    def process(self, path: Path) -> ResultDocument:
        """The result document of the image or video at ``path``.

        Raises ``ProcessingError`` when the file can't be read or decoded, and any other
        exception when reading it fails because of a bug. A file that shows no
        known screen isn't an error: its document has no readings and says why in its
        warnings.
        """
        start = time.perf_counter()
        if is_video(path):
            frames, warnings = self._read_video(path)
            return merge(frames, _ms_since(start), warnings)
        with tracing.image_span("read image"):
            image = self._pipeline.process(path)
            if image.bug is not None:
                raise image.bug
            if image.errors:
                raise ProcessingError(f"{path}: {'; '.join(image.errors)}")
        return result_document(image, _ms_since(start), self._pipeline.rules)

    def _read_video(self, path: Path) -> tuple[list[Frame], list[str]]:
        """The document of every chosen frame of the video at ``path``, and the video's warnings."""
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
            warnings = list(selection.warnings)
            frames: list[Frame] = []
            for chosen, decoded in read_frames(path, selection.frames):
                with tracing.image_span("read frame", frame_ms=chosen.ms) as reading:
                    image = self._pipeline.process(decoded, name=f"{path.name}@{chosen.ms}ms")
                    if image.errors:
                        tracing.mark_failed(reading)
                if image.errors:  # one frame failing doesn't lose the others
                    log.warning("%s at %d ms: %s", path.name, chosen.ms, "; ".join(image.errors))
                    warnings.append(at(chosen.ms, "the frame couldn't be read"))
                    continue
                frames.append(Frame(chosen.ms, result_document(image, 0, self._pipeline.rules, chosen.ms)))
        except VideoError as exc:
            raise ProcessingError(str(exc)) from exc
        return frames, warnings


def _ms_since(start: float) -> int:
    return round((time.perf_counter() - start) * 1000)
