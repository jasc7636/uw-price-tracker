"""Runs the job loop in a process of its own and sees to it that all its output is log lines.

``python -m uncharted_waters_ocr.run_worker`` starts ``python -m uncharted_waters_ocr.worker``
with the same environment. Libraries in C and C++ (FFmpeg, OpenCV, libpng, ONNX Runtime) print
plain text past Python's logging, also right before they crash. Only another process can still
read that and log it, and also log that the worker was killed, e.g. for lack of memory.

- The worker's own lines are passed on as they are.
- Any other line becomes the ``msg`` of a log line with the level ``WARN`` and the logger
  ``native``. If it was printed during a job, it carries the job's IDs.
- Signals to stop are passed on to the worker, and its exit code is this process's too.

This module must not import the worker's: this process lives as long as the worker and would
need its memory twice.
"""

import json
import re
import signal
import subprocess
import sys
from datetime import UTC, datetime
from types import FrameType
from typing import Any

from uncharted_waters_ocr.json_log import JOB_FIELDS, TELEMETRY_EXPORT_LOGGER, configure, json_line

_COLOUR = re.compile(r"\x1b\[[0-9;]*m")
_LINE_START = '{"time": '
"""How ``json_line`` starts a line."""


class _Output:
    """Writes the worker's output to stderr and remembers which job it is working on."""

    def __init__(self) -> None:
        self._job: dict[str, Any] = {}

    def pass_on(self, raw: bytes) -> None:
        """Write one line of the worker's output, turned into a log line unless it is one."""
        text = _COLOUR.sub("", raw.decode("utf-8", errors="replace")).strip()
        # A library may have printed something without a line break just before a log line.
        start = text.rfind(_LINE_START)
        if start > 0 and _log_entry(text[start:]) is not None:
            self._log_native(text[:start].strip())
            text = text[start:]
        entry = _log_entry(text)
        if entry is not None:
            if entry.get("logger") != TELEMETRY_EXPORT_LOGGER:
                # The line with the outcome is the last one of a job.
                self._job = {} if "outcome" in entry else {name: entry[name] for name in JOB_FIELDS if name in entry}
            _write(text)
        elif text:
            self._log_native(text)

    def _log_native(self, text: str) -> None:
        self.log("WARN", text, logger="native")

    def log(self, level: str, msg: str, **fields: Any) -> None:
        _write(json_line(datetime.now(UTC), level, msg, fields | self._job))


def _write(line: str) -> None:
    print(line, file=sys.stderr, flush=True)


def _log_entry(text: str) -> dict[str, Any] | None:
    try:
        entry = json.loads(text)
    except ValueError:
        return None
    return entry if isinstance(entry, dict) and {"time", "level", "msg"} <= entry.keys() else None


def run(command: list[str]) -> int:
    """Run ``command``, the worker, to its end and return the exit code."""
    output = _Output()
    stopped_by: set[int] = set()
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as worker:

        def stop(signum: int, _: FrameType | None) -> None:
            stopped_by.add(signum)
            # On Windows, Ctrl+C reaches the worker without this.
            if sys.platform != "win32":
                worker.send_signal(signum)

        for signum in (signal.SIGTERM, signal.SIGINT):
            signal.signal(signum, stop)
        assert worker.stdout is not None
        for line in worker.stdout:
            output.pass_on(line)
    if worker.returncode >= 0:
        return worker.returncode
    killed_by = -worker.returncode
    if killed_by not in stopped_by:
        output.log("ERROR", "the worker was killed", signal=signal.Signals(killed_by).name)
    return 128 + killed_by


if __name__ == "__main__":
    configure()  # for errors of this process itself
    sys.exit(run([sys.executable, "-m", "uncharted_waters_ocr.worker"]))
