"""Run the real OCR worker over the tracked test media and write the result
documents the fake backend is seeded from. Run from the repository root:

    .venv/Scripts/python frontend/src/fake/fixtures/generate_fixtures.py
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
    "Screenshot_20250403-212831.png",
    "Screenshot_20250403-214939.png",
    "Screenshot_20251103-174706.png",
    "Screenshot_20251103-175010.png",
    "snapshot_201.jpg",
    "screencapture_after_reset.mp4",
]


def main() -> None:
    rules = load_rules()
    pipeline = Pipeline(
        build_engine("tessdata_fast"), None, rules,
        fallback=build_engine("rapidocr"), min_confidence=min_confidence_from_environment(),
    )
    processor = ObservationProcessor(pipeline, video_settings_from_environment())
    out = {}
    for name in FILES:
        print("processing", name, file=sys.stderr)
        out[name] = json.loads(processor.process(IMGS / name).model_dump_json())
    target = Path(__file__).with_name("result-documents.json")
    target.write_text(json.dumps(out, indent=1), encoding="utf-8")
    print("wrote", target, file=sys.stderr)


if __name__ == "__main__":
    main()
