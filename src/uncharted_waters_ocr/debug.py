"""Debug output: images written into the --debug-dir folder."""

from pathlib import Path

import cv2

from uncharted_waters_ocr.ocr import Image


class DebugSink:
    def __init__(self, directory: Path) -> None:
        directory.mkdir(parents=True, exist_ok=True)
        self._directory = directory

    def write(self, source: Path, image: Image) -> Path:
        """Write a copy of ``image`` named after the source file; returns the written path."""
        target = self._directory / f"{source.name}.png"
        ok, encoded = cv2.imencode(".png", image)
        if not ok:
            raise OSError(f"cannot encode debug image for {source}")
        encoded.tofile(target)
        return target
