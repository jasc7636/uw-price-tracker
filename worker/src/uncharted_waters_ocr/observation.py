"""The observation processor: one media file (an image or a video) in, one result document out.
For a video, there are also pictures of the frames its readings have a place in.

Images go straight through the Pipeline. Videos (``.mp4``, ``.mov``; the server names
media files by their detected type) go through frame selection (``video``), then the
Pipeline, then merging (``merging``). A video has one language, which its first frames with
a known screen usually tell (``language``). They wait in memory until then.
"""

import logging
import time
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from uncharted_waters_ocr import tracing
from uncharted_waters_ocr.image_text import ImageText
from uncharted_waters_ocr.language import LanguageChoice
from uncharted_waters_ocr.merging import Frame, at, merge
from uncharted_waters_ocr.models import ImageResult
from uncharted_waters_ocr.ocr import Image
from uncharted_waters_ocr.pictures import PictureError, box_in_picture, make_picture
from uncharted_waters_ocr.result_document import ResultDocument, result_document
from uncharted_waters_ocr.rules import Rules
from uncharted_waters_ocr.video import ChosenFrame, VideoError, VideoSettings, is_video, read_frames, select_frames

log = logging.getLogger(__name__)

KEPT_FRAMES = 12
"""The most frames of a video that wait in memory, in full size, until its language is clear. In
the example recordings, the first one was enough, and in none were more than 6 needed. Twelve
take 91 MB at 1080 x 2340, and 300 MB in 4K."""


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

    def interpret(self, text: ImageText, image: Image, language: str | None) -> ImageResult: ...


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
                "%s: %d samples, %d frames with something new (%d while scrolling), %d frames to read",
                path.name,
                selection.samples,
                selection.candidates,
                selection.scrolled,
                len(selection.frames),
            )
            reading = _VideoReading(self._pipeline, path)
            try:
                reading.run(selection.frames)
            finally:
                for seconds in reading.stages.values():
                    tracing.record_stages(seconds)
        except VideoError as exc:
            raise ProcessingError(str(exc)) from exc
        # The frames that came before the language was known may have been interpreted last.
        failed = [at(ms, "the frame couldn't be read") for ms in sorted(reading.failed)]
        frames = sorted(reading.frames, key=lambda frame: frame.ms)
        return frames, dict(sorted(reading.pictures.items())), selection.warnings + failed


@dataclass
class _VideoReading:
    """Reading and interpreting the chosen frames of one video.

    A frame with a known screen can only be interpreted once the language is clear, which usually
    takes a few of them. Until then, the first ``KEPT_FRAMES`` stay in memory. After that, each
    frame is read and interpreted in one go. Only if the language isn't clear within the kept
    ones, the following ones are decoded once more.
    """

    pipeline: ImageReader
    path: Path
    frames: list[Frame] = field(default_factory=list)
    """In the order in which they were interpreted. Without those that failed."""
    pictures: dict[int, bytes] = field(default_factory=dict)
    """Those of all frames with readings, by time. Only merging decides which are needed, but making
    them here saves decoding the video once more."""
    failed: list[int] = field(default_factory=list)
    """The times of the frames that couldn't be read or interpreted."""
    stages: defaultdict[int, dict[str, float]] = field(default_factory=lambda: defaultdict(dict))
    """The seconds that the stages of each frame took, by its time. Its two steps are two spans."""

    def run(self, chosen: list[ChosenFrame]) -> None:
        choice = LanguageChoice(self.pipeline.rules)
        language: str | None = None
        kept: list[tuple[ChosenFrame, ImageText, Image]] = []
        dropped: dict[int, ImageText] = {}
        """The texts of the frames that have to be decoded again, by the frames' index."""

        def interpret_kept() -> None:
            while kept:
                self._interpret(*kept.pop(0), language)

        for shown, image in read_frames(self.path, chosen):
            text = self._read(shown, image)
            if text is None:
                continue
            if text.screen == "unknown":  # there is nothing to interpret, in no language
                self._interpret(shown, text, image, None)
                continue
            if language is None:
                try:
                    choice.add(text)
                except Exception as exc:
                    log.debug("failed to look for the language in %s", text.file, exc_info=True)
                    self._fail(shown, [f"{type(exc).__name__}: {exc}"])
                    continue
                language = choice.clear()
                if language is not None:
                    interpret_kept()
            if language is not None:
                self._interpret(shown, text, image, language)
            elif len(kept) < KEPT_FRAMES:
                kept.append((shown, text, image))
            else:
                dropped[shown.index] = text

        language = language or choice.best()
        interpret_kept()
        for shown, image in read_frames(self.path, [frame for frame in chosen if frame.index in dropped]):
            self._interpret(shown, dropped[shown.index], image, language)

    def _read(self, shown: ChosenFrame, image: Image) -> ImageText | None:
        """The first step for a frame; None when it failed."""
        with tracing.image_span("read frame", self.stages[shown.ms], frame_ms=shown.ms) as reading:
            text = self.pipeline.read(image, name=f"{self.path.name}@{shown.ms}ms")
            if text.error is not None:
                tracing.mark_failed(reading)
                self._fail(shown, [text.error])
                return None
        return text

    def _interpret(self, shown: ChosenFrame, text: ImageText, image: Image, language: str | None) -> None:
        """The second step for a frame, and its picture."""
        with tracing.image_span("interpret frame", self.stages[shown.ms], frame_ms=shown.ms) as interpretation:
            result = self.pipeline.interpret(text, image, language)
            if result.errors:
                tracing.mark_failed(interpretation)
                self._fail(shown, result.errors)
                return
        document = result_document(result, 0, self.pipeline.rules, shown.ms)
        self.frames.append(Frame(shown.ms, document))
        for found in document.readings:
            for place in found.locations:
                place.bbox = box_in_picture(place.bbox, image)
        if document.readings:
            try:
                self.pictures[shown.ms] = make_picture(image)
            except PictureError as exc:  # the readings count, also without it
                log.warning("a frame's picture can't be made", extra={"frame_ms": shown.ms, "error": str(exc)})

    def _fail(self, shown: ChosenFrame, errors: list[str]) -> None:
        """One frame failing doesn't lose the others."""
        log.warning("%s at %d ms: %s", self.path.name, shown.ms, "; ".join(errors))
        self.failed.append(shown.ms)


def _ms_since(start: float) -> int:
    return round((time.perf_counter() - start) * 1000)
