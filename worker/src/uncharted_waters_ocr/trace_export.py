"""Sends the worker's spans to an OpenTelemetry collector, over HTTP.

Jobs never wait for it: spans are sent in the background, from a buffer of limited size, and
dropped when it is full. Only a worker with a collector imports this module, because
OpenTelemetry's SDK takes memory.
"""

import logging
import threading
import time
from collections.abc import Callable

from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.trace.sampling import ALWAYS_ON
from opentelemetry.trace import Tracer

from uncharted_waters_ocr.json_log import TRACE_EXPORT_LOGGER

log = logging.getLogger(TRACE_EXPORT_LOGGER)

CLOSE_SECONDS = 3.0
"""How long ``close`` waits for the last spans to be sent."""

FAILURE_LOG_SECONDS = 60.0
"""Failures to send are logged once in this time at most."""


class TraceExport:
    """Records spans and sends them to the collector at ``url``, which needn't run."""

    def __init__(self, url: str, clock: Callable[[], float] = time.monotonic) -> None:
        sdk_log = logging.getLogger("opentelemetry")
        sdk_log.handlers = [_FailureHandler(clock)]
        sdk_log.propagate = False
        # Not at exit: that would wait for up to 30 seconds.
        self._provider = TracerProvider(ALWAYS_ON, Resource({"service.name": "worker"}), shutdown_on_exit=False)
        self._provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(url.rstrip("/") + "/v1/traces")))

    @property
    def tracer(self) -> Tracer:
        return self._provider.get_tracer("uncharted-waters/worker")

    def close(self) -> None:
        """Send the spans that are left, for a few seconds at most."""
        # The SDK has no time limit for this. The thread ends with the process.
        closing = threading.Thread(target=self._provider.shutdown, name="close-traces", daemon=True)
        closing.start()
        closing.join(CLOSE_SECONDS)


class _FailureHandler(logging.Handler):
    """Logs the SDK's warnings and errors as the worker's own, once a minute at most.

    The SDK reports every failed attempt to send, and also when the buffer is full.
    """

    def __init__(self, clock: Callable[[], float]) -> None:
        super().__init__(logging.WARNING)
        self._clock = clock
        self._logged_at: float | None = None

    def emit(self, record: logging.LogRecord) -> None:
        now = self._clock()
        if self._logged_at is not None and now - self._logged_at < FAILURE_LOG_SECONDS:
            return
        self._logged_at = now
        log.warning("sending traces failed", extra={"error": record.getMessage()})
