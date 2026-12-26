"""Sends the worker's spans and metrics to an OpenTelemetry collector, over HTTP.

Jobs don't wait for it, except for a moment at their last attempt (see ``metrics``). Spans are
sent in the background, from a buffer of limited size, and dropped when it is full. Metrics are
sent at the start and once a minute, also while no job is waiting, so that a worker that has gone
missing shows. Every count is the total since the start, so a failure only leaves a gap.

Only a worker with a collector imports this module, because OpenTelemetry's SDK takes memory.
"""

import logging
import socket
import threading
import time
from collections.abc import Callable

from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.metrics import Meter
from opentelemetry.sdk.metrics import AlwaysOffExemplarFilter, MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.trace.sampling import ALWAYS_ON
from opentelemetry.trace import Tracer

from uncharted_waters_ocr.json_log import TELEMETRY_EXPORT_LOGGER

log = logging.getLogger(TELEMETRY_EXPORT_LOGGER)

CLOSE_SECONDS = 3.0
"""How long ``close`` waits for the last spans and metrics to be sent."""

SEND_SECONDS = 2.0
"""How long ``send_metrics`` waits for the collector."""

FAILURE_LOG_SECONDS = 60.0
"""Failures to send are logged once in this time at most."""

_SCOPE = "uncharted-waters/worker"


class TelemetryExport:
    """Records spans and metrics and sends them to the collector at ``url``, which needn't run."""

    def __init__(self, url: str, clock: Callable[[], float] = time.monotonic) -> None:
        sdk_log = logging.getLogger("opentelemetry")
        sdk_log.handlers = [_FailureHandler(clock)]
        sdk_log.propagate = False
        # The host's name, which is the container's ID, tells the metrics of several workers apart.
        source = Resource({"service.name": "worker", "service.instance.id": socket.gethostname()})
        url = url.rstrip("/")
        # Not at exit: that would wait for up to 30 seconds.
        self._tracers = TracerProvider(ALWAYS_ON, source, shutdown_on_exit=False)
        self._tracers.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(url + "/v1/traces")))
        self._meters = MeterProvider(
            [PeriodicExportingMetricReader(OTLPMetricExporter(url + "/v1/metrics"))],
            source,
            shutdown_on_exit=False,
            # No trace IDs next to the values: nothing uses them.
            exemplar_filter=AlwaysOffExemplarFilter(),
        )

    @property
    def tracer(self) -> Tracer:
        return self._tracers.get_tracer(_SCOPE)

    @property
    def meter(self) -> Meter:
        return self._meters.get_meter(_SCOPE)

    def send_metrics(self) -> None:
        """Send the metrics now, for a few seconds at most. After that, it goes on in the background."""
        thread = threading.Thread(target=self._meters.force_flush, name="send-metrics", daemon=True)
        thread.start()
        thread.join(SEND_SECONDS)

    def close(self) -> None:
        """Send the spans and metrics that are left, for a few seconds at most."""
        deadline = time.monotonic() + CLOSE_SECONDS
        # At the same time, so that neither uses up the other's time. The SDK has no time
        # limit that holds for both. The threads end with the process.
        closing = [
            threading.Thread(target=provider.shutdown, name="close-telemetry", daemon=True)
            for provider in (self._tracers, self._meters)
        ]
        for thread in closing:
            thread.start()
        for thread in closing:
            thread.join(max(0.0, deadline - time.monotonic()))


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
        what = "metrics" if "metric" in record.name else "traces"
        log.warning("sending %s failed", what, extra={"error": record.getMessage()})
