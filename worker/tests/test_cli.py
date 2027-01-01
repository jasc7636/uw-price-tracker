"""Thin subprocess checks on the command-line entry point."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from conftest import ENGINE_PARAMS, IMGS, requires_engine, requires_engine_package, requires_rapidocr, write_rules

from uncharted_waters_ocr.ocr import ENGINE_NAMES


def run_cli(
    *args: str | Path, cwd: Path | None = None, rules_file: Path | None = None, env: dict[str, str] | None = None
) -> subprocess.CompletedProcess[str]:
    """Run the CLI with ``RULES_FILE`` set to ``rules_file``, or unset (the bundled rules), and
    ``OCR_FALLBACK_MIN_CONFIDENCE`` unset; ``env`` adds variables."""
    unset = ("RULES_FILE", "OCR_FALLBACK_MIN_CONFIDENCE")
    env = {key: value for key, value in os.environ.items() if key not in unset} | (env or {})
    if rules_file is not None:
        env["RULES_FILE"] = str(rules_file)
    return subprocess.run(
        [sys.executable, "-m", "uncharted_waters_ocr", *map(str, args)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        cwd=cwd,
        env=env,
        timeout=600,
    )


def test_refuses_to_run_without_engine() -> None:
    proc = run_cli(IMGS / "snapshot_001.jpg")

    assert proc.returncode != 0
    assert proc.stdout == ""
    assert "--engine" in proc.stderr


@pytest.mark.parametrize("engine", ENGINE_PARAMS)
def test_writes_one_record_per_input_and_fails_on_bad_files(engine: str, tmp_path: Path) -> None:
    corrupt = tmp_path / "corrupt.png"
    corrupt.write_bytes(b"this is not an image")
    missing = tmp_path / "missing.png"
    good = IMGS / "snapshot_101.jpg"

    proc = run_cli("--engine", engine, good, missing, corrupt)

    assert proc.returncode != 0
    records = [json.loads(line) for line in proc.stdout.splitlines()]
    assert [r["file"] for r in records] == [str(good), str(missing), str(corrupt)]
    assert all(r["engine"] == engine for r in records)
    assert [r["language"] for r in records] == ["en", None, None]
    assert records[0]["errors"] == []
    assert records[1]["errors"] != []
    assert records[2]["errors"] != []


@requires_rapidocr
def test_output_option_writes_json_lines_to_file_and_succeeds(tmp_path: Path) -> None:
    out = tmp_path / "result.jsonl"
    images = [IMGS / "snapshot_101.jpg", IMGS / "Screenshot_20250403-212831.png"]

    proc = run_cli("--engine", "rapidocr", "-o", out, *images)

    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == ""
    records = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    assert [r["file"] for r in records] == [str(p) for p in images]
    assert all(set(r["timings"]) == {"load", "classify", "segment", "ocr", "total"} for r in records)


@pytest.mark.parametrize("engine", [pytest.param(name, marks=requires_engine_package(name)) for name in ENGINE_NAMES])
def test_missing_model_files_stop_the_run_instead_of_downloading(engine: str, tmp_path: Path) -> None:
    # Model files are looked up relative to the working directory; this one has none.
    proc = run_cli("--engine", engine, IMGS / "snapshot_101.jpg", cwd=tmp_path)

    assert proc.returncode == 2
    assert proc.stdout == ""
    assert "download_models.py" in proc.stderr
    assert not (tmp_path / "models").exists(), "nothing may be downloaded at first use"


def test_rules_file_that_violates_the_schema_stops_the_run(tmp_path: Path) -> None:
    rules_file = write_rules(tmp_path, price_check="tolerance")

    proc = run_cli("--engine", "rapidocr", IMGS / "snapshot_101.jpg", rules_file=rules_file)

    assert proc.returncode == 2
    assert proc.stdout == ""
    assert f"error: rules file {rules_file}" in proc.stderr
    assert "$.price_check: 'tolerance' is not one of ['rounded_pct']" in proc.stderr


def test_missing_rules_file_stops_the_run(tmp_path: Path) -> None:
    proc = run_cli("--engine", "rapidocr", IMGS / "snapshot_101.jpg", rules_file=tmp_path / "missing.json")

    assert proc.returncode == 2
    assert proc.stdout == ""
    assert "missing.json: cannot read it" in proc.stderr


@requires_rapidocr
def test_rules_file_env_selects_the_rules(tmp_path: Path) -> None:
    # Rules that know no city: the market screen's city stays unmatched.
    rules_file = write_rules(tmp_path, cities=["Tortuga"])

    proc = run_cli("--engine", "rapidocr", IMGS / "Screenshot_20250403-212831.png", rules_file=rules_file)

    assert proc.returncode == 0, proc.stderr
    record = json.loads(proc.stdout)
    assert record["city_raw"] is not None and record["city_matched"] is None


@requires_engine("tessdata_fast")
@requires_rapidocr
def test_fallback_engine_reads_again_what_the_first_engine_cannot_be_trusted_on(tmp_path: Path) -> None:
    image = IMGS / "Screenshot_20250403-212831.png"

    proc = run_cli("--engine", "tessdata_fast", "--fallback-engine", "rapidocr", image)

    assert proc.returncode == 0, proc.stderr
    record = json.loads(proc.stdout)
    assert (record["engine"], record["fallback_engine"]) == ("tessdata_fast", "rapidocr")
    engines = {engine for card in record["cards"] for engine in card["engines"].values()}
    assert engines == {"tessdata_fast", "rapidocr"}, "both engines read something on this image"


def test_invalid_fallback_minimum_confidence_stops_the_run() -> None:
    env = {"OCR_FALLBACK_MIN_CONFIDENCE": "eighty"}

    proc = run_cli("--engine", "tessdata_fast", "--fallback-engine", "rapidocr", IMGS / "snapshot_101.jpg", env=env)

    assert proc.returncode == 2
    assert proc.stdout == ""
    assert "OCR_FALLBACK_MIN_CONFIDENCE" in proc.stderr
