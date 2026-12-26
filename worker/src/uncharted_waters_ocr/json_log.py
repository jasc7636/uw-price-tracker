"""The worker's log format: one JSON object per line, with the field names of the server's log.

Every line has ``time``, ``level`` (``DEBUG``, ``INFO``, ``WARN`` or ``ERROR``) and ``msg``.
What else belongs to a line is a field of its own: the ``extra`` of the log call, the fields of
the surrounding ``log_fields`` block, and ``exception``, the traceback.

Only the worker uses this; the command-line tool logs plain text. This module imports nothing
but the standard library, because ``run_worker`` is meant to stay small.
"""

import json
import logging
import sys
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime
from types import TracebackType
from typing import Any, TextIO

log = logging.getLogger(__name__)

JOB_FIELDS = ("job_id", "attempt", "observation_id", "trace_id", "span_id")
"""The fields that say which job a line is about, and which trace while traces are recorded."""

TELEMETRY_EXPORT_LOGGER = "uncharted_waters_ocr.telemetry_export"
"""Logs from a thread of its own, at any time. So its lines don't say whether a job is running."""

_fields: ContextVar[dict[str, Any]] = ContextVar("log_fields", default={})

_LEVELS = {"WARNING": "WARN", "CRITICAL": "ERROR"}
"""Python's level names that the server's log calls differently or doesn't have."""

_RECORD_ATTRIBUTES = vars(logging.makeLogRecord({})).keys() | {"message", "asctime"}
"""What every log record has; other attributes come from the ``extra`` of the log call."""


def json_line(time: datetime, level: str, msg: str, fields: dict[str, Any]) -> str:
    """One line of the log, without its line break. ``fields`` can't replace the first three.

    Only ASCII, so that the line is valid whatever the encoding of the output is.
    """
    stamp = time.astimezone(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")
    shared = {"time": stamp, "level": level, "msg": msg}
    return json.dumps(shared | fields | shared, default=str)


@contextmanager
def log_fields(**fields: Any) -> Iterator[None]:
    """Add ``fields`` to every line logged inside, whichever module or library logs it.

    A thread started inside has them only when it runs in a copy of the context.
    """
    token = _fields.set(_fields.get() | fields)
    try:
        yield
    finally:
        _fields.reset(token)


class _JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        fields = {"logger": record.name} | _fields.get()
        fields |= {name: value for name, value in vars(record).items() if name not in _RECORD_ATTRIBUTES}
        if record.exc_info:
            fields["exception"] = self.formatException(record.exc_info)
        level = _LEVELS.get(record.levelname, record.levelname)
        return json_line(datetime.fromtimestamp(record.created, UTC), level, record.getMessage(), fields)


def json_handler(stream: TextIO) -> logging.Handler:
    """A log handler that writes the worker's format to ``stream``."""
    handler = logging.StreamHandler(stream)
    handler.setFormatter(_JsonFormatter())
    return handler


def configure() -> None:
    """Send everything Python code reports to stderr in the worker's format.

    That is the log from INFO on, warnings, and exceptions that nothing handles. Call it before
    the OCR engines are built.
    """
    handler = json_handler(sys.stderr)
    logging.basicConfig(level=logging.INFO, handlers=[handler])
    # RapidOCR's logger doesn't pass its lines on. On import, it gives itself a handler with
    # coloured text, unless it has one already.
    logging.getLogger("RapidOCR").addHandler(handler)
    logging.captureWarnings(True)
    sys.excepthook = _process_ends
    threading.excepthook = _thread_ends
    sys.unraisablehook = _exception_ignored


def _process_ends(kind: type[BaseException], exc: BaseException, traceback: TracebackType | None) -> None:
    if not issubclass(kind, KeyboardInterrupt):  # Ctrl+C while the engines load
        log.error("the process stopped because of an unexpected error", exc_info=(kind, exc, traceback))


def _thread_ends(args: threading.ExceptHookArgs) -> None:
    if args.exc_value is not None and not issubclass(args.exc_type, SystemExit):
        exc_info = (args.exc_type, args.exc_value, args.exc_traceback)
        log.error("a thread stopped because of an unexpected error", exc_info=exc_info)


def _exception_ignored(args: sys.UnraisableHookArgs) -> None:
    """For exceptions that Python can't raise anywhere, such as those in ``__del__``."""
    if args.exc_value is not None:
        exc_info = (args.exc_type, args.exc_value, args.exc_traceback)
        log.error("an unexpected error was ignored", exc_info=exc_info)
