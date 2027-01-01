"""The spans of a job: where its time went, for the trace of the upload that queued it.

A trace of an upload goes on in the worker like this::

    wait in queue        on the first attempt only
    job attempt          one per attempt
      choose frames      videos only
      read image         images only
        load, classify, segment, ocr, fallback
      read frame         videos only, one per frame that is read
        classify, segment, ocr, fallback
      interpret frame    videos only, one per frame, at once or when the language is known
        ocr, fallback
      save result

Some stages of an image run many times, such as ``ocr`` once per patch. Each stage is one span
with the total time, from when it first began. A trace has no spans of patches.

Spans must never hold file names, OCR texts, prices or the texts of errors, which can quote
them. A failed span only says that it failed; the log has the reason.

Code that a job runs calls ``span``, ``image_span`` and ``stage`` without knowing about the job.
Outside a job, as in the command-line tool, they do nothing. This module needs only
OpenTelemetry's API; ``telemetry_export`` sends the spans.
"""

import os
import time
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime
from urllib.parse import urlsplit

from opentelemetry.context import Context
from opentelemetry.trace import NoOpTracer, Span, SpanKind, StatusCode, Tracer, format_span_id, format_trace_id
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

from uncharted_waters_ocr import metrics

COLLECTOR_VARIABLE = "OTEL_EXPORTER_OTLP_ENDPOINT"

type Attributes = Mapping[str, str | int]


@dataclass
class _StageTime:
    """How long one stage of an image took so far."""

    started_at: int
    """When it first began, in nanoseconds since the epoch."""
    nanoseconds: int = 0
    reads: int = 0
    failed: bool = False


_tracer: ContextVar[Tracer] = ContextVar("tracer", default=NoOpTracer())
"""The tracer of the current job."""

_stages: ContextVar[dict[str, _StageTime] | None] = ContextVar("stages", default=None)
"""The stages of the image that is being read, in a job."""


def collector_from_environment() -> str | None:
    """``OTEL_EXPORTER_OTLP_ENDPOINT``, the collector's address; None when neither traces nor metrics are recorded.

    Raises ``ValueError`` when it isn't the address of an HTTP server.
    """
    address = os.environ.get(COLLECTOR_VARIABLE, "").strip()
    if not address:
        return None
    try:
        url = urlsplit(address)
        valid = url.scheme in ("http", "https") and bool(url.hostname)
    except ValueError:
        valid = False
    if not valid:
        raise ValueError(f"{COLLECTOR_VARIABLE} must be an address like http://alloy:4318, not {address!r}")
    return address


@contextmanager
def job_attempt(
    tracer: Tracer, trace_context: str | None, waiting_since: datetime | None, attributes: Attributes
) -> Iterator[Span]:
    """The span of one attempt at a job, which the spans started inside belong to.

    It continues the trace in ``trace_context``, a W3C ``traceparent``. Without a valid one it
    starts a trace. ``waiting_since`` is when the job was queued, for the span of its wait,
    which ends now; None leaves that span out.
    """
    upload = TraceContextTextMapPropagator().extract({"traceparent": trace_context or ""}, Context())
    now = time.time_ns()
    token = _tracer.set(tracer)
    try:
        with _span("job attempt", attributes, upload, SpanKind.CONSUMER, now) as attempt:
            if waiting_since is not None:
                # The database's clock may be ahead of this one.
                queued_at = min(now, int(waiting_since.timestamp() * 1e9))
                # Next to the attempt, or below it when that is where the trace starts.
                wait = tracer.start_span(
                    "wait in queue", upload or None, attributes=attributes, start_time=queued_at
                )
                wait.end(now)
            yield attempt
    finally:
        _tracer.reset(token)


@contextmanager
def span(name: str, **attributes: str | int) -> Iterator[Span]:
    """A span below the current one. An exception that leaves it marks it as failed."""
    with _span(name, attributes) as current:
        yield current


@contextmanager
def image_span(name: str, seconds: dict[str, float] | None = None, **attributes: str | int) -> Iterator[Span]:
    """The span of reading one image, with a span below it for each ``stage`` that ran inside.

    The stages' times also go into the worker's metrics. An image that is read in several spans
    would be measured several times there, so give each of them the same ``seconds``: the times
    are added to it instead, for ``record_stages`` after the last span.
    """
    total: dict[str, float] = {} if seconds is None else seconds
    stages: dict[str, _StageTime] = {}
    token = _stages.set(stages)
    try:
        with _span(name, attributes) as image:
            try:
                yield image
            finally:
                for stage_name, spent in stages.items():
                    reads = {"reads": spent.reads} if spent.reads else {}
                    below = _tracer.get().start_span(stage_name, attributes=reads, start_time=spent.started_at)
                    if spent.failed:
                        mark_failed(below)
                    below.end(spent.started_at + spent.nanoseconds)
                    total[stage_name] = total.get(stage_name, 0) + spent.nanoseconds / 1e9
                if seconds is None:
                    record_stages(total)
    finally:
        _stages.reset(token)


def record_stages(seconds: Mapping[str, float]) -> None:
    """Put the total times of one image's stages into the worker's metrics."""
    for name, spent in seconds.items():
        metrics.record_stage(name, spent)


@contextmanager
def stage(name: str, reads: int = 0) -> Iterator[None]:
    """Add the time spent inside, and the number of patches read, to a stage of the current image."""
    stages = _stages.get()
    if stages is None:
        yield
        return
    spent = stages.setdefault(name, _StageTime(time.time_ns()))
    start = time.perf_counter_ns()
    try:
        yield
    except Exception:
        spent.failed = True
        raise
    finally:
        spent.nanoseconds += time.perf_counter_ns() - start
        spent.reads += reads


def mark_failed(failed: Span) -> None:
    """Mark a span as failed. The reason stays out, because it can quote what was read."""
    failed.set_status(StatusCode.ERROR)


def log_ids(current: Span) -> dict[str, str]:
    """The fields that link a log line to ``current``; none when it isn't recorded."""
    if not current.is_recording():
        return {}
    ids = current.get_span_context()
    return {"trace_id": format_trace_id(ids.trace_id), "span_id": format_span_id(ids.span_id)}


@contextmanager
def _span(
    name: str,
    attributes: Attributes,
    parent: Context | None = None,
    kind: SpanKind = SpanKind.INTERNAL,
    start_time: int | None = None,
) -> Iterator[Span]:
    with _tracer.get().start_as_current_span(
        name, parent, kind, attributes, start_time=start_time, record_exception=False, set_status_on_exception=False
    ) as current:
        try:
            yield current
        except Exception:
            mark_failed(current)
            raise
