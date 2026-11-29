"""Thin subprocess checks on the command-line entry point."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

from conftest import ENGINE_PARAMS, IMGS, requires_engine_package, requires_rapidocr

from uncharted_waters_ocr.ocr import ENGINE_NAMES


def run_cli(*args: str | Path, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "uncharted_waters_ocr", *map(str, args)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        cwd=cwd,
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
