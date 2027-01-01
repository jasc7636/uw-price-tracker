"""Run the real OCR worker over the tracked test media, and over sell_goods.jpg in
this folder, which shows no known screen. Write what the fake backend is seeded
from: the result documents, and the pictures of the
recording's frames as ``frames/<frame_ms>ms.jpg``. Run from worker/, where
the engines find their models:

    ../.venv/Scripts/python ../frontend/src/fake/fixtures/generate_fixtures.py
"""

import json
import sys
from pathlib import Path

from uncharted_waters_ocr.fallback import min_confidence_from_environment
from uncharted_waters_ocr.ocr import build_engine
from uncharted_waters_ocr.observation import ObservationProcessor
from uncharted_waters_ocr.pipeline import Pipeline
from uncharted_waters_ocr.rules import load_rules
from uncharted_waters_ocr.video import video_settings_from_environment

ROOT = Path(__file__).resolve().parents[4]
IMGS = ROOT / "worker" / "tests" / "imgs"
FILES = [
    IMGS / "Screenshot_20250403-212831.png",
    IMGS / "Screenshot_20250403-214939.png",
    IMGS / "Screenshot_20251103-174706.png",
    IMGS / "Screenshot_20251103-175010.png",
    IMGS / "snapshot_201.jpg",
    IMGS / "screencapture_after_reset.mp4",
    IMGS / "german_purchase.jpg",
    IMGS / "spanish_purchase.jpg",
    Path(__file__).with_name("sell_goods.jpg"),
]


def main() -> None:
    rules = load_rules()
    pipeline = Pipeline(
        build_engine("tessdata_fast"), None, rules,
        fallback=build_engine("rapidocr"), min_confidence=min_confidence_from_environment(),
    )
    processor = ObservationProcessor(pipeline, video_settings_from_environment())
    out = {}
    pictures = {}
    for file in FILES:
        print("processing", file.name, file=sys.stderr)
        processed = processor.process(file)
        out[file.name] = json.loads(processed.document.model_dump_json())
        pictures |= processed.pictures
    target = Path(__file__).with_name("result-documents.json")
    target.write_text(json.dumps(out, indent=1), encoding="utf-8")
    frames = target.with_name("frames")
    frames.mkdir(exist_ok=True)
    for old in frames.glob("*ms.jpg"):
        old.unlink()
    for frame_ms, picture in pictures.items():
        (frames / f"{frame_ms}ms.jpg").write_bytes(picture)
    print("wrote", target, "and", len(pictures), "pictures", file=sys.stderr)


if __name__ == "__main__":
    main()
