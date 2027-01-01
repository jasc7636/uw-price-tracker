"""What the worker counts and measures: how jobs end, how long they take, and how well the OCR reads.

``WorkerMetrics`` has the instruments. The job loop makes its own the current one while it works
on a job, so code that a job runs calls ``record_read``, ``record_fallback`` and ``record_stage``
without knowing about the job. Outside a job, as in the command-line tool, they do nothing.

Every value of a label is one of a few known ones. No label may tell which job, observation or
alliance a value is from, or what was read. This module needs only OpenTelemetry's API;
``telemetry_export`` sends the metrics.
"""

from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Literal, get_args

from opentelemetry.metrics import Meter

type Outcome = Literal["done", "unreadable", "internal_error", "taken_over"]
"""How an attempt at a job ended. ``taken_over`` means that another worker has the job by now,
so this one's result was dropped."""

type Trigger = Literal["no_text", "unparsed", "invalid", "low_confidence", "title_bar", "button_labels"]
"""Why the fallback engine read something again: the first four are those of
``uncharted_waters_ocr.fallback``, in its order. The others are the classifier's: what looks like
the title bar of Products Info had no known title (``title_bar``), and the buttons of what looks
like a market screen didn't read as its tabs (``button_labels``)."""

KINDS = ("image", "video")
MAX_ATTEMPTS = 3
"""The queue gives a job up after so many (``expire_jobs`` in the server's migrations)."""

_JOB_SECONDS = (0.5, 1, 2, 3, 5, 10, 20, 30, 60, 120, 300, 600)
_STAGE_SECONDS = (0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10)
_CONFIDENCES = (0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1)


class WorkerMetrics:
    """The worker's instruments, created with ``meter``. ``engines`` are the names of those it reads with.

    The counters start at zero for every value of their labels, so that the first one counts as
    an increase. Metrics are sent now and then. ``send_now`` sends them at once: the zeros, before
    any job adds to them, and the claim of a job's last attempt, before the job can kill the
    worker. No one else learns of that.
    """

    def __init__(
        self, meter: Meter, engines: Iterable[str] = (), send_now: Callable[[], None] = lambda: None
    ) -> None:
        self._send_now = send_now
        self._attempts = meter.create_counter(
            "job.attempts", "{attempt}", "Attempts at jobs that ended, by the kind of file and how they ended."
        )
        self._claims = meter.create_counter("job.claims", "{claim}", "Claimed jobs, by the number of the attempt.")
        self._duration = meter.create_histogram(
            "job.duration",
            "s",
            "Time from claiming a job to its saved result, by the kind of file. Only of jobs that were done.",
            explicit_bucket_boundaries_advisory=_JOB_SECONDS,
        )
        self._stages = meter.create_histogram(
            "ocr.stage.duration",
            "s",
            "Time of each stage of reading one image or frame.",
            explicit_bucket_boundaries_advisory=_STAGE_SECONDS,
        )
        self._reads = meter.create_counter("ocr.reads", "{read}", "Pieces of an image that were read, by engine.")
        self._fallback_reads = meter.create_counter(
            "ocr.fallback.reads", "{read}", "Reads by the fallback engine, by why the first one wasn't trusted."
        )
        self._confidence = meter.create_histogram(
            "ocr.confidence",
            "1",
            "Confidence of the reads that found text, from 0 to 1, by engine.",
            explicit_bucket_boundaries_advisory=_CONFIDENCES,
        )
        for kind in KINDS:
            for outcome in get_args(Outcome.__value__):
                self._attempts.add(0, {"kind": kind, "outcome": outcome})
        for attempt in range(1, MAX_ATTEMPTS + 1):
            self._claims.add(0, {"attempt": attempt})
        for engine in engines:
            self._reads.add(0, {"engine": engine})
        for trigger in get_args(Trigger.__value__):
            self._fallback_reads.add(0, {"trigger": trigger})
        self._send_now()

    @contextmanager
    def current(self) -> Iterator[None]:
        """Make these the metrics that the functions below record in."""
        token = _current.set(self)
        try:
            yield
        finally:
            _current.reset(token)

    def claimed(self, attempt: int) -> None:
        """Count a claimed job. An attempt whose end isn't known is counted only here."""
        self._claims.add(1, {"attempt": attempt})
        if attempt >= MAX_ATTEMPTS:
            self._send_now()

    def ended(self, kind: str, outcome: Outcome, seconds: float) -> None:
        """Count an attempt that ended after ``seconds``."""
        self._attempts.add(1, {"kind": kind, "outcome": outcome})
        if outcome == "done":
            self._duration.record(seconds, {"kind": kind})


_current: ContextVar[WorkerMetrics | None] = ContextVar("metrics", default=None)
"""The metrics of the current job."""


def record_read(engine: str, confidence: float | None = None) -> None:
    """Count one read by ``engine``. ``confidence`` is None when it found no text, or when it isn't rated."""
    if (metrics := _current.get()) is not None:
        metrics._reads.add(1, {"engine": engine})
        if confidence is not None:
            metrics._confidence.record(confidence, {"engine": engine})


def record_fallback(trigger: Trigger, reads: int = 1) -> None:
    """Count reads by the fallback engine, which ``record_read`` counts too."""
    if (metrics := _current.get()) is not None:
        metrics._fallback_reads.add(reads, {"trigger": trigger})


def record_stage(stage: str, seconds: float) -> None:
    """Record how long a stage of one image or frame took in total."""
    if (metrics := _current.get()) is not None:
        metrics._stages.record(seconds, {"stage": stage})
