"""The worker's process seen from outside: its output, its exit code and its signals."""

import os
import signal
import subprocess
import sys
from typing import Any

import pytest

from conftest import log_entries, requires_engine_package

posix_only = pytest.mark.skipif(sys.platform == "win32", reason="Windows has no signals to send to a process")

JOB = {
    "job_id": 7,
    "attempt": 2,
    "observation_id": "01JE5Q8M3XK2T4V7W9Y0Z1A2B3",
    "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
    "span_id": "00f067aa0ba902b7",
}

LOGGING = f"""
import logging, os, signal, sys, time
from uncharted_waters_ocr import json_log
json_log.configure()
log = logging.getLogger("test")
job = json_log.log_fields(**{JOB})
"""
"""The start of a stand-in for the worker, which logs as the worker does."""


def _start(worker: str) -> subprocess.Popen[str]:
    """Run ``worker``, Python code, the way ``run_worker`` runs the worker."""
    code = "import sys; from uncharted_waters_ocr.run_worker import run; sys.exit(run([sys.executable, '-c', sys.argv[1]]))"
    return subprocess.Popen(
        [sys.executable, "-c", code, LOGGING + worker], stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8"
    )


def _run(worker: str) -> tuple[int, list[dict[str, Any]]]:
    process = _start(worker)
    output, log = process.communicate(timeout=60)
    assert output == ""
    return process.returncode, log_entries(log)


@pytest.mark.parametrize(
    ("settings", "reason"),
    [
        ({}, "MEDIA_DIR is required"),
        ({"MEDIA_DIR": ".", "VIDEO_SAMPLE_FPS": "0"}, "VIDEO_SAMPLE_FPS"),
        ({"MEDIA_DIR": ".", "VIDEO_SCROLL_FPS": "0"}, "VIDEO_SCROLL_FPS"),
        ({"MEDIA_DIR": ".", "OCR_ENGINE": "eyes"}, "unknown engine 'eyes'"),
        ({"MEDIA_DIR": ".", "OTEL_EXPORTER_OTLP_ENDPOINT": "alloy:4318"}, "OTEL_EXPORTER_OTLP_ENDPOINT"),
    ],
)
def test_a_setup_error_is_one_line_and_stops_the_worker(settings: dict[str, str], reason: str) -> None:
    environment = {name: value for name, value in os.environ.items() if name != "MEDIA_DIR"}

    result = subprocess.run(
        [sys.executable, "-m", "uncharted_waters_ocr.run_worker"],
        env=environment | settings,
        capture_output=True,
        encoding="utf-8",
        timeout=60,
    )

    assert (result.returncode, result.stdout) == (2, "")
    (entry,) = log_entries(result.stderr)
    assert (entry["msg"], entry["level"]) == ("the worker can't start", "ERROR")
    assert reason in entry["error"]


def test_what_libraries_print_becomes_log_lines() -> None:
    code, entries = _run(
        """
os.write(2, b"\\x1b[0;93m[W:onnxruntime] no device ID\\x1b[m\\n\\n")
with job:
    log.info("job started")
    os.write(2, b"[mov] moov atom not found\\n")
    print("printed", flush=True)
    log.info("job finished", extra={"outcome": "unreadable"})
os.write(2, b"{\\"not\\": \\"a log line\\"}\\nno line break \\xff")
"""
    )

    assert code == 0
    assert [entry["msg"] for entry in entries] == [
        "[W:onnxruntime] no device ID",
        "job started",
        "[mov] moov atom not found",
        "printed",
        "job finished",
        '{"not": "a log line"}',
        "no line break \ufffd",
    ]
    printed = [entry for entry in entries if entry["logger"] == "native"]
    assert len(printed) == 5 and all(entry["level"] == "WARN" for entry in printed)
    # What is printed during a job carries its IDs, and nothing else does.
    assert [{name: entry[name] for name in JOB if name in entry} for entry in entries] == [{}, *[JOB] * 4, {}, {}]


def test_a_failure_to_send_traces_during_a_job_does_not_end_it() -> None:
    _, entries = _run(
        """
import threading
with job:
    log.info("job started")
    failed = logging.getLogger(json_log.TELEMETRY_EXPORT_LOGGER).warning
    sender = threading.Thread(target=failed, args=["sending traces failed"])  # which knows no job
    sender.start()
    sender.join()
    os.write(2, b"[mov] moov atom not found\\n")
"""
    )

    _, failure, printed = entries
    assert failure["msg"] == "sending traces failed" and "job_id" not in failure
    assert {name: printed[name] for name in JOB} == JOB


def test_an_unexpected_error_is_one_line() -> None:
    code, entries = _run("raise RuntimeError('a bug')")

    assert code == 1
    (entry,) = entries
    assert entry["level"] == "ERROR"
    assert entry["exception"].startswith("Traceback") and entry["exception"].endswith("RuntimeError: a bug")


def test_a_log_line_after_unfinished_text_stays_a_line_of_its_own() -> None:
    _, entries = _run(
        """
with job:
    os.write(2, b"no line break")
    log.info("job finished", extra={"outcome": "done"})
os.write(2, b"later\\n")
"""
    )

    assert [(entry["msg"], "job_id" in entry) for entry in entries] == [
        ("no line break", False),  # printed before the first line that names the job
        ("job finished", True),
        ("later", False),
    ]


def test_a_field_cannot_replace_the_shared_ones() -> None:
    _, (entry,) = _run("log.info('text', extra={'level': 'odd', 'time': 'late', 'city': 'Faro'})")

    assert (entry["msg"], entry["level"], entry["city"]) == ("text", "INFO", "Faro")


def test_ending_a_thread_on_purpose_is_not_an_error() -> None:
    assert _run("import threading; t = threading.Thread(target=sys.exit); t.start(); t.join()") == (0, [])


def test_an_exception_that_python_ignores_is_one_line() -> None:
    _, (entry,) = _run(
        """
class Broken:
    def __del__(self):
        raise RuntimeError("a bug")
Broken()
"""
    )

    assert entry["level"] == "ERROR" and entry["exception"].endswith("RuntimeError: a bug")


def test_an_unexpected_error_in_a_thread_and_a_warning_are_one_line_each() -> None:
    code, entries = _run(
        """
import threading, warnings
warnings.warn("old function")
thread = threading.Thread(target=lambda: 1 / 0)
thread.start()
thread.join()
"""
    )

    assert code == 0
    warning, error = entries
    assert "old function" in warning["msg"] and warning["level"] == "WARN"
    assert error["exception"].endswith("ZeroDivisionError: division by zero")


@requires_engine_package("rapidocr")
def test_rapidocrs_own_logger_uses_the_same_format() -> None:
    _, entries = _run(
        """
import rapidocr
with job:
    logging.getLogger("RapidOCR").error("no text found")
"""
    )

    entry = entries[-1]
    assert (entry["msg"], entry["level"], entry["logger"]) == ("no text found", "ERROR", "RapidOCR")
    assert {name: entry[name] for name in JOB} == JOB


@posix_only
def test_a_crash_is_logged_with_its_job_and_its_last_words() -> None:
    code, entries = _run(
        """
with job:
    log.info("job started")
    os.write(2, b"free(): invalid pointer\\n")
    os.abort()
"""
    )

    assert code == 128 + signal.SIGABRT
    _, last_words, killed = entries
    assert last_words["msg"] == "free(): invalid pointer"
    assert (killed["msg"], killed["level"], killed["signal"]) == ("the worker was killed", "ERROR", "SIGABRT")
    assert {name: killed[name] for name in JOB} == JOB


@posix_only
def test_a_stop_signal_reaches_the_worker_which_ends_in_its_own_time() -> None:
    process = _start(
        """
def stop(*_):
    time.sleep(0.5)
    log.info("stopped")
    sys.exit(0)
signal.signal(signal.SIGTERM, stop)
log.info("ready")
time.sleep(30)
"""
    )
    assert process.stderr is not None
    first = process.stderr.readline()
    process.send_signal(signal.SIGTERM)
    _, rest = process.communicate(timeout=20)

    assert process.returncode == 0
    assert [entry["msg"] for entry in log_entries(first + rest)] == ["ready", "stopped"]


@posix_only
def test_a_stop_signal_during_start_up_is_not_a_crash() -> None:
    process = _start("log.info('starting'); time.sleep(30)")
    assert process.stderr is not None
    first = process.stderr.readline()
    process.send_signal(signal.SIGTERM)
    _, rest = process.communicate(timeout=20)

    assert process.returncode == 128 + signal.SIGTERM
    assert [entry["msg"] for entry in log_entries(first + rest)] == ["starting"]
