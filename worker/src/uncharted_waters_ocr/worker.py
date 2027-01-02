"""The job loop: takes jobs from the Postgres queue and turns each into a result document.
It saves pictures of a recording's frames next to the recording.

The server owns the database. The worker connects as a role that may only execute four
functions:

- ``claim_job(worker_id, lease)`` takes the next waiting job (or one whose lease ran out),
  taking turns among the alliances;
- ``extend_job(job_id, attempt, lease)`` renews the lease of a claimed job;
- ``complete_job(job_id, attempt, result)`` stores the result document, which the database
  validates against the shared schema, and marks the observation done;
- ``fail_job(job_id, attempt, error)`` marks the observation failed.

No transaction stays open while a file is processed: each call commits on its own. While a
file is processed, a background thread extends the job's lease every third of it, so that a
long video isn't taken over; a worker that dies stops extending, and another worker takes
the job over once the lease has run out. A job gets at most three attempts. The server
notifies the ``uw_jobs`` channel when it commits new jobs; the loop also polls every 10-30 s,
because notifications aren't durable.

Run it with ``python -m uncharted_waters_ocr.run_worker``, which starts this module in a process
of its own and turns what native libraries print into log lines (see there). The log is one JSON
object per line, on stderr (see ``uncharted_waters_ocr.json_log``). Configuration comes from the
environment: the libpq variables (``PGHOST``, ``PGUSER``, ``PGPASSWORD``, ...) or
``DATABASE_URL``, ``MEDIA_DIR`` (the media folder, which must be writable for the pictures),
``OCR_ENGINE`` (default ``tessdata_fast``), ``OCR_FALLBACK_MIN_CONFIDENCE`` (default 0.50),
``VIDEO_SAMPLE_FPS`` (default 4), ``VIDEO_SCROLL_FPS`` (default 10), ``VIDEO_MAX_OCR_FRAMES``
(default 300), ``RULES_FILE`` and
``OTEL_EXPORTER_OTLP_ENDPOINT``, the collector that gets the jobs' traces and the worker's metrics
(default none; see ``uncharted_waters_ocr.tracing`` and ``uncharted_waters_ocr.metrics``).

Both engines are loaded once at start-up: ``OCR_ENGINE`` reads every patch, and RapidOCR
reads again the patches it can't be trusted on (see ``uncharted_waters_ocr.fallback``).
"""

import contextvars
import logging
import os
import random
import signal
import socket
import sys
import threading
import time
from collections.abc import Collection, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Protocol

import psycopg
from opentelemetry.metrics import NoOpMeter
from opentelemetry.trace import NoOpTracer, Tracer
from psycopg.types.json import Jsonb

from uncharted_waters_ocr import json_log, tracing
from uncharted_waters_ocr.json_log import log_fields
from uncharted_waters_ocr.metrics import Outcome, WorkerMetrics
from uncharted_waters_ocr.observation import Processed, ProcessingError
from uncharted_waters_ocr.pictures import PictureError, picture_path, save_picture, saved_pictures
from uncharted_waters_ocr.result_document import ResultDocument

log = logging.getLogger("uncharted_waters_ocr.worker")

JOBS_CHANNEL = "uw_jobs"
"""The channel the server notifies when it commits new jobs."""

DEFAULT_LEASE = timedelta(minutes=2)
"""How long a claimed job stays with this worker, unless extended, before another one may take
it over. The loop extends it every third of it while it processes the job."""

FALLBACK_ENGINE = "rapidocr"
"""Reads again the patches the ``OCR_ENGINE`` can't be trusted on."""

POLL_SECONDS = (10.0, 30.0)
"""The loop polls at a random interval in this range when no notification arrives."""


class Processor(Protocol):
    """Turns one media file into its result document, and a video also into pictures of its frames.

    Raises when the file can't be processed.
    """

    def process(self, path: Path) -> Processed: ...


@dataclass(frozen=True)
class Job:
    """A claimed job, as ``claim_job`` returns it."""

    job_id: int
    attempt: int
    observation_id: str
    kind: str
    content_type: str
    media_path: str
    trace_context: str | None
    """The trace of the upload that queued it, as a W3C ``traceparent``. None when the server records none."""
    queued_at: datetime


class JobLoop:
    """Claims jobs on ``conn`` (an autocommit connection as the worker role) and processes them.

    ``tracer`` records each job as part of its upload's trace, by default not at all. ``engine``
    is the name of the OCR engine there. ``metrics`` counts and measures them, by default not at all.
    """

    def __init__(
        self,
        conn: psycopg.Connection[Any],
        processor: Processor,
        media_dir: Path,
        worker_id: str,
        lease: timedelta = DEFAULT_LEASE,
        engine: str = "",
        tracer: Tracer | None = None,
        metrics: WorkerMetrics | None = None,
    ) -> None:
        if not conn.autocommit:
            raise ValueError("the job loop needs an autocommit connection")
        self._conn = conn
        self._processor = processor
        self._media_dir = media_dir.resolve()
        self._worker_id = worker_id
        self._lease = lease
        self._engine = engine
        self._tracer = NoOpTracer() if tracer is None else tracer
        self._metrics = WorkerMetrics(NoOpMeter("none")) if metrics is None else metrics

    def run_once(self) -> bool:
        """Claim and finish one job. Returns False when no job was waiting."""
        job = self._claim()
        if job is None:
            return False
        start = time.perf_counter()
        self._metrics.claimed(job.attempt)
        ids: dict[str, str | int] = {
            "job_id": job.job_id, "attempt": job.attempt, "observation_id": job.observation_id
        }  # fmt: skip
        waiting_since = job.queued_at if job.attempt == 1 else None
        with (
            tracing.job_attempt(
                self._tracer, job.trace_context, waiting_since, ids | {"kind": job.kind, "engine": self._engine}
            ) as attempt,
            log_fields(**ids, **tracing.log_ids(attempt)),
            self._metrics.current(),
        ):
            log.info("job started")
            try:
                outcome = self._work_on(job)
            except psycopg.OperationalError as exc:
                # Neither the result nor a failure can be stored; the job's lease runs out.
                log.warning("the database connection was lost during the job", extra={"error": str(exc)})
                raise
            self._metrics.ended(job.kind, outcome, time.perf_counter() - start)
            attempt.set_attribute("outcome", outcome)
            if outcome in ("unreadable", "internal_error"):
                tracing.mark_failed(attempt)
            level = logging.WARNING if outcome == "taken_over" else logging.INFO
            log.log(level, "job finished", extra={"outcome": outcome})
        return True

    def _work_on(self, job: Job) -> Outcome:
        """Process ``job`` and store its result or its failure."""
        # The error is shown to members, so it says what went wrong without the worker's
        # paths or internals; the log has the details.
        try:
            path = self._media_file(job)
            if not path.is_file():
                log.error("media file is missing", extra={"file": str(path)})
                return self._fail(job, "internal_error", "The uploaded file is missing on the server.")
            with self._lease_kept(job):
                processed = self._processor.process(path)
                # Before the job is completed, so that a finished recording has its pictures.
                self._save_pictures(path, processed.pictures)
        except ProcessingError as exc:
            log.warning("the file can't be read", extra={"error": str(exc)})
            kind = "a video" if job.kind == "video" else "an image"
            return self._fail(job, "unreadable", f"The file can't be read as {kind}.")
        except Exception:  # any failure of one file ends its job, never the loop
            log.exception("processing failed")
            return self._fail(job, "internal_error", "Processing failed because of an internal error.")
        try:
            with tracing.span("save result"):
                done = self._complete(job, processed.document)
        except psycopg.OperationalError:
            raise  # the connection is gone
        except psycopg.DatabaseError as exc:
            # The database refused the result document: it doesn't match the schema
            # (SQLSTATE 22023) or can't be stored. Only the main message is logged, because
            # the details can quote whole rows.
            log.error("result document refused", extra={"error": exc.diag.message_primary or str(exc), "sqlstate": exc.sqlstate})
            return self._fail(job, "internal_error", "Processing failed because of an internal error.")
        if not done:
            return "taken_over"
        self._delete_pictures(job, keep=processed.pictures.keys())
        return "done"

    def _save_pictures(self, recording: Path, pictures: dict[int, bytes]) -> None:
        """Put the pictures of the recording's frames next to it, as far as possible."""
        for frame_ms, picture in pictures.items():
            try:
                save_picture(picture, picture_path(recording, frame_ms), self._media_dir)
            except PictureError as exc:  # the readings count, also without it
                log.warning("a frame's picture can't be saved", extra={"frame_ms": frame_ms, "error": str(exc)})

    def _delete_pictures(self, job: Job, keep: Collection[int] = ()) -> None:
        """Delete the pictures of the job's recording except those of the frames at ``keep``.

        Also finds those of an earlier attempt that broke off. Call it only once this worker has
        ended the job: until then, another worker may have taken it over and saved its own.
        """
        if job.kind != "video":
            return
        try:
            recording = self._media_file(job)
            kept = {picture_path(recording, frame_ms) for frame_ms in keep}
            for picture in saved_pictures(recording):
                if picture not in kept:
                    picture.unlink(missing_ok=True)
        except (OSError, ValueError) as exc:  # the job has ended, whatever is left over
            log.warning("pictures can't be deleted", extra={"error": str(exc)})

    def run_forever(self, stop: threading.Event) -> None:
        """Process jobs until ``stop`` is set, waiting for notifications or polling in between."""
        self._conn.execute(f"LISTEN {JOBS_CHANNEL}")
        while not stop.is_set():
            while not stop.is_set() and self.run_once():
                pass
            self._wait(random.uniform(*POLL_SECONDS), stop)

    def _wait(self, seconds: float, stop: threading.Event) -> None:
        """Wait up to ``seconds`` for a notification, checking ``stop`` every second."""
        deadline = time.monotonic() + seconds
        while not stop.is_set() and (left := deadline - time.monotonic()) > 0:
            for _ in self._conn.notifies(timeout=min(1.0, left), stop_after=1):
                return

    @contextmanager
    def _lease_kept(self, job: Job) -> Iterator[None]:
        """Extend the lease of ``job`` every third of it in a background thread while inside."""
        done = threading.Event()

        def extend() -> None:
            interval = self._lease.total_seconds() / 3
            while not done.wait(interval):
                try:
                    if not self._extend(job):
                        log.warning("another worker took over the job while it was processed")
                        return
                except psycopg.Error as exc:
                    # The connection is likely gone; the loop notices once processing ends.
                    log.warning("extending the lease failed", extra={"error": str(exc)})
                    return

        # In a copy of the context, so that its log lines carry the job's IDs too.
        context = contextvars.copy_context()
        thread = threading.Thread(target=context.run, args=(extend,), name=f"lease-{job.job_id}", daemon=True)
        thread.start()
        try:
            yield
        finally:
            done.set()
            thread.join()

    def _media_file(self, job: Job) -> Path:
        path = (self._media_dir / job.media_path).resolve()
        if not path.is_relative_to(self._media_dir):
            raise ValueError(f"media path {job.media_path!r} leaves the media folder")
        return path

    def _claim(self) -> Job | None:
        row = self._conn.execute(
            "SELECT job_id, attempt, observation_id, kind, content_type, media_path, trace_context, queued_at"
            " FROM claim_job(%s, %s)",
            (self._worker_id, self._lease),
        ).fetchone()
        return None if row is None else Job(*row)

    def _extend(self, job: Job) -> bool:
        row = self._conn.execute(
            "SELECT extend_job(%s, %s, %s)", (job.job_id, job.attempt, self._lease)
        ).fetchone()
        return bool(row and row[0])

    def _complete(self, job: Job, document: ResultDocument) -> bool:
        row = self._conn.execute(
            "SELECT complete_job(%s, %s, %s)",
            (job.job_id, job.attempt, Jsonb(document.model_dump(mode="json"))),
        ).fetchone()
        return bool(row and row[0])

    def _fail(self, job: Job, outcome: Outcome, error: str) -> Outcome:
        """Mark the job failed and delete its pictures. Returns ``outcome``, unless another worker has the job by now."""
        row = self._conn.execute("SELECT fail_job(%s, %s, %s)", (job.job_id, job.attempt, error)).fetchone()
        if not (row and row[0]):
            return "taken_over"
        self._delete_pictures(job)
        return outcome


def main() -> int:
    """Run the worker until SIGTERM or SIGINT. Returns 2 on setup errors."""
    json_log.configure()  # first, for errors in the imports too
    from uncharted_waters_ocr.fallback import min_confidence_from_environment
    from uncharted_waters_ocr.ocr import EngineUnavailable, build_engine
    from uncharted_waters_ocr.observation import ObservationProcessor
    from uncharted_waters_ocr.pipeline import Pipeline
    from uncharted_waters_ocr.rules import RulesError, load_rules
    from uncharted_waters_ocr.video import video_settings_from_environment

    media_dir = os.environ.get("MEDIA_DIR", "")
    try:
        if not media_dir:
            raise ValueError("MEDIA_DIR is required")
        rules = load_rules()
        min_confidence = min_confidence_from_environment()
        video = video_settings_from_environment()
        collector = tracing.collector_from_environment()
        # Last: loading the engines takes seconds, and their libraries may print warnings.
        engine = build_engine(os.environ.get("OCR_ENGINE", "tessdata_fast"))
        fallback = None if engine.name == FALLBACK_ENGINE else build_engine(FALLBACK_ENGINE)
    except (RulesError, ValueError, EngineUnavailable) as exc:
        log.error("the worker can't start", extra={"error": str(exc)})
        return 2
    pipeline = Pipeline(engine, None, rules, fallback=fallback, min_confidence=min_confidence)
    processor = ObservationProcessor(pipeline, video)
    worker_id = f"{socket.gethostname()}:{os.getpid()}"
    export = metrics = None
    if collector is not None:
        from uncharted_waters_ocr.telemetry_export import TelemetryExport

        export = TelemetryExport(collector)
        metrics = WorkerMetrics(export.meter, [e.name for e in (engine, fallback) if e is not None], export.send_metrics)

    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())

    log.info(
        "worker ready",
        extra={
            "worker_id": worker_id,
            "engine": engine.name,
            "fallback": fallback.name if fallback else None,
            "min_confidence": min_confidence,
            "video_sample_fps": video.sample_fps,
            "video_scroll_fps": video.scroll_fps,
            "video_max_ocr_frames": video.max_ocr_frames,
        },
    )
    while not stop.is_set():
        try:
            # An empty conninfo means the libpq variables.
            with psycopg.connect(os.environ.get("DATABASE_URL", ""), autocommit=True) as conn:
                JobLoop(
                    conn,
                    processor,
                    Path(media_dir),
                    worker_id,
                    engine=engine.name,
                    tracer=None if export is None else export.tracer,
                    metrics=metrics,
                ).run_forever(stop)
        except psycopg.OperationalError as exc:
            log.warning("database connection lost; reconnecting in 5 s", extra={"error": str(exc)})
            stop.wait(5)
    if export is not None:
        export.close()
    log.info("worker stopped", extra={"worker_id": worker_id})
    return 0


if __name__ == "__main__":
    sys.exit(main())
