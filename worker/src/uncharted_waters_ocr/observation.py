"""The observation processor: one media file (an uploaded image) in, one result document out."""

import time
from pathlib import Path

from uncharted_waters_ocr.pipeline import Pipeline
from uncharted_waters_ocr.result_document import ResultDocument, result_document


class ProcessingError(Exception):
    """The media file can't be processed (it can't be read or decoded); the job fails."""


class ObservationProcessor:
    """Built once with a Pipeline, then reused for every observation."""

    def __init__(self, pipeline: Pipeline) -> None:
        self._pipeline = pipeline

    def process(self, path: Path) -> ResultDocument:
        """The result document of the image at ``path``.

        Raises ``ProcessingError`` when the file can't be processed. A file that is an image
        but shows no known screen isn't an error: its document has no readings and says why
        in its warnings.
        """
        start = time.perf_counter()
        image = self._pipeline.process(path)
        if image.errors:
            raise ProcessingError(f"{path}: {'; '.join(image.errors)}")
        processing_ms = round((time.perf_counter() - start) * 1000)
        return result_document(image, processing_ms, self._pipeline.rules)
