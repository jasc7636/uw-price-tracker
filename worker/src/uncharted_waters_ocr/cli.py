"""Command-line entry point: argument parsing, engine construction, per-file loop, JSON Lines."""

import argparse
import io
import logging
import sys
import time
from collections.abc import Sequence
from pathlib import Path
from typing import TextIO

from uncharted_waters_ocr.debug import DebugSink
from uncharted_waters_ocr.fallback import (
    DEFAULT_MIN_CONFIDENCE,
    MIN_CONFIDENCE_VARIABLE,
    min_confidence_from_environment,
)
from uncharted_waters_ocr.ocr import ENGINE_NAMES, EngineUnavailable, build_engine
from uncharted_waters_ocr.pipeline import Pipeline
from uncharted_waters_ocr.rules import RulesError, load_rules

log = logging.getLogger("uncharted_waters_ocr")


def parse_args(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m uncharted_waters_ocr",
        description="Read market prices from Uncharted Waters screenshots.",
    )
    parser.add_argument("--engine", required=True, choices=ENGINE_NAMES, help="OCR engine to use")
    parser.add_argument(
        "--fallback-engine",
        choices=ENGINE_NAMES,
        help=f"read again with this engine what --engine can't be trusted on ({MIN_CONFIDENCE_VARIABLE} "
        f"sets the minimum confidence, default {DEFAULT_MIN_CONFIDENCE:.2f})",
    )
    parser.add_argument("--debug-dir", type=Path, help="write debug images into this directory")
    parser.add_argument("-o", "--output", type=Path, help="write JSON Lines here instead of stdout")
    parser.add_argument("-v", "--verbose", action="store_true", help="verbose logging on stderr")
    parser.add_argument("files", nargs="+", type=Path, metavar="FILE", help="screenshot files")
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    """Run the CLI. Returns 0 if every image was processed, 1 if any failed, 2 on setup errors."""
    args = parse_args(argv)
    logging.basicConfig(stream=sys.stderr, level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    if args.verbose:
        log.setLevel(logging.DEBUG)

    # The settings first: a broken rules file stops the run before the engines load.
    try:
        rules = load_rules()
        min_confidence = min_confidence_from_environment()
    except (RulesError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    names = [args.engine] if args.fallback_engine is None else [args.engine, args.fallback_engine]
    engines = []
    for name in names:
        start = time.perf_counter()
        try:
            engines.append(build_engine(name))
        except EngineUnavailable as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 2
        log.info("loaded engine %s in %.0f ms", name, (time.perf_counter() - start) * 1000)

    debug = DebugSink(args.debug_dir) if args.debug_dir else None
    fallback = engines[1] if len(engines) > 1 else None
    pipeline = Pipeline(engines[0], debug, rules, fallback=fallback, min_confidence=min_confidence)
    if args.output is None:
        # Same bytes on Windows and Linux: UTF-8, \n line endings.
        if isinstance(sys.stdout, io.TextIOWrapper):
            sys.stdout.reconfigure(encoding="utf-8", newline="\n")
        return _run(pipeline, args.files, sys.stdout)
    with args.output.open("w", encoding="utf-8", newline="\n") as out:
        return _run(pipeline, args.files, out)


def _run(pipeline: Pipeline, files: list[Path], out: TextIO) -> int:
    failed = 0
    for index, path in enumerate(files, start=1):
        result = pipeline.process(path)
        out.write(result.model_dump_json() + "\n")
        out.flush()
        if result.errors:
            failed += 1
            log.warning("%s: %s", path, "; ".join(result.errors))
        log.info("[%d/%d] %s: screen=%s timings=%s", index, len(files), path, result.screen, result.timings)
    if failed:
        log.warning("%d of %d images failed", failed, len(files))
    return 1 if failed else 0
