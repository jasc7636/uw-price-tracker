"""Sending the worker's traces and metrics, against a stand-in for the collector."""

import io
import logging
import queue
import socket
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest

from conftest import closed_port, log_entries
from uncharted_waters_ocr.json_log import json_handler
from uncharted_waters_ocr.metrics import WorkerMetrics
from uncharted_waters_ocr.telemetry_export import TelemetryExport
from uncharted_waters_ocr.tracing import COLLECTOR_VARIABLE, collector_from_environment


@contextmanager
def _collector(answer: Callable[[str, bytes], int]) -> Iterator[str]:
    """An HTTP server that passes each request's path and body to ``answer``, which returns the status."""

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            status = answer(self.path, self.rfile.read(int(self.headers["Content-Length"])))
            self.send_response(status)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, *_: Any) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture
def log() -> Iterator[io.StringIO]:
    stream = io.StringIO()
    handler = json_handler(stream)
    logging.getLogger().addHandler(handler)
    yield stream
    logging.getLogger().removeHandler(handler)


def test_what_is_left_is_sent_when_the_worker_stops(log: io.StringIO) -> None:
    received: list[tuple[str, bytes]] = []

    def accept(path: str, body: bytes) -> int:
        received.append((path, body))
        return 200

    with _collector(accept) as address:
        export = TelemetryExport(address + "/")
        export.tracer.start_span("a span").end()
        export.meter.create_counter("a.counter").add(1)
        export.close()

    bodies = dict(received)
    assert len(received) == 2 and bodies.keys() == {"/v1/traces", "/v1/metrics"}
    assert b"a span" in bodies["/v1/traces"] and b"a.counter" in bodies["/v1/metrics"]
    for body in bodies.values():
        assert b"service.name" in body and b"worker" in body
        # Several workers would otherwise send the same series.
        assert b"service.instance.id" in body and socket.gethostname().encode() in body
    assert log.getvalue() == ""


def test_an_idle_worker_keeps_sending_its_metrics(log: io.StringIO, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OTEL_METRIC_EXPORT_INTERVAL", "20")  # milliseconds, instead of a minute
    received: queue.Queue[tuple[str, bytes]] = queue.Queue()

    def accept(path: str, body: bytes) -> int:
        received.put((path, body))
        return 200

    with _collector(accept) as address:
        export = TelemetryExport(address)
        WorkerMetrics(export.meter, ["tessdata_fast"])

        for _ in range(5):
            path, body = received.get(timeout=10)
            assert path == "/v1/metrics"
            assert b"job.claims" in body and b"job.attempts" in body and b"internal_error" in body
        export.close()

    assert log.getvalue() == ""


@pytest.mark.parametrize("hangs", [False, True], ids=["answers", "hangs"])
def test_metrics_can_be_sent_at_once(hangs: bool, log: io.StringIO) -> None:
    received: queue.Queue[bytes] = queue.Queue()
    release = threading.Event()

    def accept(path: str, body: bytes) -> int:
        received.put(body)
        if hangs:
            release.wait(30)
        return 200

    with _collector(accept) as address:
        export = TelemetryExport(address)
        export.meter.create_counter("a.counter").add(1)
        start = time.monotonic()
        export.send_metrics()
        assert time.monotonic() - start < 4, "the job has to go on"
        assert b"a.counter" in received.get_nowait()
        release.set()
        export.close()

    assert log.getvalue() == ""


def test_failed_exports_are_logged_once_a_minute(log: io.StringIO, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OTEL_BSP_SCHEDULE_DELAY", "20")  # milliseconds, instead of 5 seconds
    attempts = threading.Semaphore(0)
    now = 0.0

    def refuse(path: str, body: bytes) -> int:
        attempts.release()
        return 400  # which isn't tried again

    def fail_to_send(times: int) -> None:
        for _ in range(times):
            export.tracer.start_span("a span").end()
            assert attempts.acquire(timeout=10), "the worker didn't try to send its traces"

    with _collector(refuse) as address:
        export = TelemetryExport(address, clock=lambda: now)
        fail_to_send(4)
        # By the fourth attempt, the first three have been dealt with.
        (failure,) = log_entries(log.getvalue())
        assert (failure["msg"], failure["level"]) == ("sending traces failed", "WARN")
        assert "400" in failure["error"]

        now = 61.0
        fail_to_send(2)
        assert len(log_entries(log.getvalue())) == 2
        export.close()


def test_failures_to_send_metrics_share_the_limit(log: io.StringIO, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OTEL_METRIC_EXPORT_INTERVAL", "20")  # milliseconds, instead of a minute
    attempts: dict[str, threading.Semaphore] = {
        "/v1/metrics": threading.Semaphore(0), "/v1/traces": threading.Semaphore(0)
    }  # fmt: skip

    def refuse(path: str, body: bytes) -> int:
        attempts[path].release()
        return 400  # which isn't tried again

    with _collector(refuse) as address:
        export = TelemetryExport(address)
        export.meter.create_counter("a.counter").add(1)
        for _ in range(3):
            assert attempts["/v1/metrics"].acquire(timeout=10), "the worker didn't try to send its metrics"
        export.tracer.start_span("a span").end()
        export.close()
        assert attempts["/v1/traces"].acquire(timeout=10), "the worker didn't try to send its traces"

    (failure,) = log_entries(log.getvalue())
    assert (failure["msg"], failure["level"]) == ("sending metrics failed", "WARN")
    assert "400" in failure["error"]


@pytest.mark.parametrize("hangs", [False, True], ids=["refuses connections", "hangs"])
def test_a_collector_that_cannot_be_reached_delays_nothing(
    hangs: bool, log: io.StringIO, monkeypatch: pytest.MonkeyPatch
) -> None:
    # So small that the spans below don't fit in.
    monkeypatch.setenv("OTEL_BSP_MAX_QUEUE_SIZE", "10")
    monkeypatch.setenv("OTEL_BSP_MAX_EXPORT_BATCH_SIZE", "10")
    release = threading.Event()

    def hang(path: str, body: bytes) -> int:
        release.wait(30)
        return 200

    with _collector(hang) if hangs else closed_port() as address:
        export = TelemetryExport(address)
        start = time.monotonic()
        for _ in range(500):
            export.tracer.start_span("a span").end()
        assert time.monotonic() - start < 1

        start = time.monotonic()
        export.close()
        assert time.monotonic() - start < 5, "stopping takes a few seconds at most"
        release.set()

    assert len(log_entries(log.getvalue())) <= 1


def test_the_collectors_address_comes_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(COLLECTOR_VARIABLE, raising=False)
    assert collector_from_environment() is None
    monkeypatch.setenv(COLLECTOR_VARIABLE, " ")
    assert collector_from_environment() is None
    monkeypatch.setenv(COLLECTOR_VARIABLE, "http://alloy:4318")
    assert collector_from_environment() == "http://alloy:4318"
    for address in ("alloy:4318", "alloy", "ftp://alloy:4318", "http://", "http://[alloy"):
        monkeypatch.setenv(COLLECTOR_VARIABLE, address)
        with pytest.raises(ValueError, match=COLLECTOR_VARIABLE):
            collector_from_environment()
