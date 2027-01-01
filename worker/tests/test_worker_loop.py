"""The job loop against a real Postgres with the server's schema.

Needs ``TEST_DATABASE_URL`` (a Postgres server and a user allowed to create databases and
roles, like the server's tests), Go (the server's ``migrate`` command creates the schema and
the worker role) and the ``tessdata_fast`` engine. Skipped with a reason otherwise.
"""

import io
import logging
import os
import re
import secrets
import shutil
import subprocess
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass, replace
from datetime import timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import StatusCode

from conftest import IMGS, REPO_ROOT, closed_port, log_entries, requires_engine
from videos import Pause, nearest_still, read_image, write_video
from uncharted_waters_ocr.json_log import json_handler
from uncharted_waters_ocr.metrics import WorkerMetrics
from uncharted_waters_ocr.observation import ObservationProcessor, Processed, ProcessingError
from uncharted_waters_ocr.ocr import Image, TextLine, build_engine
from uncharted_waters_ocr.pipeline import Pipeline
from uncharted_waters_ocr.result_document import ResultDocument
from uncharted_waters_ocr.telemetry_export import TelemetryExport
from uncharted_waters_ocr.worker import JobLoop, Processor

SCREENSHOT = IMGS / "Screenshot_20251103-174706.png"

WORKER_PASSWORD = "test-worker-password"
"""The worker role's password; the server's tests use the same one."""

pytestmark = [
    pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="TEST_DATABASE_URL is not set"),
    pytest.mark.skipif(shutil.which("go") is None, reason="Go is needed to create the server's schema"),
    pytest.mark.skipif(not (REPO_ROOT / "server" / "go.mod").is_file(), reason="needs the repository's server folder"),
    requires_engine("tessdata_fast"),
]


def _with_database(url: str, name: str, user: tuple[str, str] | None = None) -> str:
    parts = urlsplit(url)
    netloc = parts.netloc
    if user is not None:
        netloc = f"{user[0]}:{user[1]}@{netloc.rsplit('@', 1)[-1]}"
    return urlunsplit((parts.scheme, netloc, "/" + name, parts.query, parts.fragment))


@dataclass
class Database:
    admin_url: str
    """Connects as the server's (owning) user."""
    worker_url: str
    """Connects as the worker role, which may only call the queue functions."""


@pytest.fixture
def database() -> Iterator[Database]:
    """A throwaway database migrated by the server, dropped afterwards."""
    server_url = os.environ["TEST_DATABASE_URL"]
    name = "uwtest_" + secrets.token_hex(8)
    with psycopg.connect(server_url, autocommit=True) as conn:
        conn.execute(f"CREATE DATABASE {name}")
    try:
        admin_url = _with_database(server_url, name)
        subprocess.run(
            ["go", "run", "./cmd/server", "migrate"],
            cwd=REPO_ROOT / "server",
            env=os.environ | {"DATABASE_URL": admin_url, "WORKER_DB_PASSWORD": WORKER_PASSWORD},
            check=True,
            capture_output=True,
            timeout=600,
        )
        yield Database(admin_url, _with_database(server_url, name, ("uw_worker", WORKER_PASSWORD)))
    finally:
        with psycopg.connect(server_url, autocommit=True) as conn:
            conn.execute(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)")


def _queue_screenshot(admin_url: str, media_dir: Path, image: Path, trace_context: str | None = None) -> str:
    """Store ``image`` like an upload would and queue its job; returns the observation id."""
    return _queue_media(admin_url, media_dir, image, "image", "image/png", trace_context)


def _queue_media(
    admin_url: str, media_dir: Path, file: Path, kind: str, content_type: str, trace_context: str | None = None
) -> str:
    """Store ``file`` like an upload would and queue its job; returns the observation id."""
    alliance_id = "01JE5NX4D7QH6B2C9F0G1J3K5M"
    observation_id = "01JE5Q8M3XK2T4V7W9Y0Z1A2B3"
    media_path = f"{alliance_id}/{observation_id}{file.suffix}"
    (media_dir / alliance_id).mkdir(parents=True)
    (media_dir / ".tmp").mkdir()  # the server creates it when it starts
    shutil.copyfile(file, media_dir / media_path)
    with psycopg.connect(admin_url) as conn:
        conn.execute(
            """INSERT INTO alliances (id, name, created_at, member_token_hash, member_token_enc, admin_token_hash)
               VALUES (%s, 'Test', now(), %s, %s, %s)""",
            (alliance_id, secrets.token_bytes(32), b"x", secrets.token_bytes(32)),
        )
        conn.execute(
            """INSERT INTO observations (id, alliance_id, kind, content_type, file_name, file_hash,
                                         uploaded_at, captured_at, media_path, media_size)
               VALUES (%s, %s, %s, %s, %s, %s, now(), now(), %s, %s)""",
            (
                observation_id,
                alliance_id,
                kind,
                content_type,
                file.name,
                secrets.token_bytes(32),
                media_path,
                file.stat().st_size,
            ),
        )
        conn.execute(
            "INSERT INTO jobs (observation_id, alliance_id, trace_context) VALUES (%s, %s, %s)",
            (observation_id, alliance_id, trace_context),
        )
    return observation_id


@pytest.fixture(scope="module")
def processor() -> ObservationProcessor:
    """The observation processor as the worker builds it, with the tessdata_fast engine."""
    return ObservationProcessor(Pipeline(build_engine("tessdata_fast")))


class LogLines:
    """What the worker logs during a test."""

    def __init__(self) -> None:
        self.stream = io.StringIO()

    def of_job(self, observation_id: str) -> list[dict[str, Any]]:
        """Every line so far, each checked to be about this job's first attempt."""
        entries = log_entries(self.stream.getvalue())
        for entry in entries:
            assert (entry["job_id"], entry["attempt"], entry["observation_id"]) == (1, 1, observation_id), entry
        return entries


@pytest.fixture
def log_lines() -> Iterator[LogLines]:
    lines = LogLines()
    handler = json_handler(lines.stream)
    root = logging.getLogger()
    level = root.level
    root.addHandler(handler)
    root.setLevel(logging.INFO)
    yield lines
    root.removeHandler(handler)
    root.setLevel(level)


def _observation(admin_url: str, observation_id: str) -> tuple[str, str | None]:
    with psycopg.connect(admin_url) as conn:
        row = conn.execute("SELECT status, error FROM observations WHERE id = %s", (observation_id,)).fetchone()
    assert row is not None
    return row[0], row[1]


def test_one_iteration_completes_a_queued_screenshot(
    database: Database, processor: ObservationProcessor, tmp_path: Path
) -> None:
    media_dir = tmp_path / "media"
    observation_id = _queue_screenshot(database.admin_url, media_dir, SCREENSHOT)

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        loop = JobLoop(conn, processor, media_dir, worker_id="test-worker")
        assert loop.run_once() is True
        assert loop.run_once() is False, "the queue should be empty after the only job"

    with psycopg.connect(database.admin_url) as conn:
        status, error, cities, language = conn.execute(
            "SELECT status, error, cities, language FROM observations WHERE id = %s", (observation_id,)
        ).fetchone() or (None, None, None, None)
        readings = conn.execute(
            "SELECT count(*) FILTER (WHERE NOT rejected) FROM readings WHERE observation_id = %s", (observation_id,)
        ).fetchone()
        jobs = conn.execute("SELECT count(*) FROM jobs").fetchone()
    assert (status, error) == ("done", None)
    assert cities, "the screenshot shows a city"
    assert language == "en"
    assert readings is not None and readings[0] > 0, "the screenshot has accepted readings"
    assert jobs == (0,)
    assert _files(media_dir) == set(), "a screenshot has no pictures"


def test_one_iteration_completes_a_queued_video(
    database: Database, processor: ObservationProcessor, tmp_path: Path
) -> None:
    video = tmp_path / "recording.mp4"
    write_video(video, [read_image(IMGS / "Screenshot_20250403-212831.png"), read_image(IMGS / "Screenshot_20250403-212847.png")])
    observation_id = _queue_media(database.admin_url, tmp_path / "media", video, "video", "video/mp4")

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        assert JobLoop(conn, processor, tmp_path / "media", worker_id="test-worker").run_once() is True

    with psycopg.connect(database.admin_url) as conn:
        status, error, cities = conn.execute(
            "SELECT status, error, cities FROM observations WHERE id = %s", (observation_id,)
        ).fetchone() or (None, None, None)
        rows = conn.execute(
            "SELECT item, locations FROM readings WHERE observation_id = %s AND NOT rejected", (observation_id,)
        ).fetchall()
    assert (status, error) == ("done", None)
    assert cities == ["Boston"]
    goods = [item for item, _ in rows]
    assert "Pearls" in goods and len(goods) == len(set(goods)), goods
    assert all(places for _, places in rows)
    assert all(place["frame_ms"] is not None and place["matches"] for _, places in rows for place in places)
    assert [len(places) for item, places in rows if item == "Pearls"] == [2], "Pearls are on both stills"


BOSTON = [IMGS / "Screenshot_20250403-212831.png", IMGS / "Screenshot_20250403-212847.png"]
"""Boston's Purchase tab, scrolled to the top and down by two rows."""


def _queue_recording(admin_url: str, media_dir: Path, stills: Sequence[Path] = BOSTON) -> tuple[str, list[Pause]]:
    """Queue a recording of ``stills``; returns the observation id and when each still is shown."""
    video = media_dir.parent / "recording.mp4"
    pauses = write_video(video, [read_image(still) for still in stills])
    return _queue_media(admin_url, media_dir, video, "video", "video/mp4"), pauses


def _files(media_dir: Path) -> set[str]:
    """The names of all files in the media folder but the uploaded one."""
    uploaded = re.compile(r"[0-9A-Z]{26}\.\w+")
    return {file.name for file in media_dir.rglob("*") if file.is_file() and not uploaded.fullmatch(file.name)}


def _expected_pictures(admin_url: str, observation_id: str) -> set[str]:
    """The names of the pictures of the frames that the stored readings have places in."""
    with psycopg.connect(admin_url) as conn:
        rows = conn.execute(
            "SELECT DISTINCT place ->> 'frame_ms' FROM readings, jsonb_array_elements(locations) place WHERE observation_id = %s",
            (observation_id,),
        ).fetchall()
    return {f"{observation_id}_{frame_ms}ms.jpg" for (frame_ms,) in rows}


def _run_once(database: Database, processor: Processor, media_dir: Path) -> None:
    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        assert JobLoop(conn, processor, media_dir, worker_id="test-worker").run_once() is True


def test_the_pictures_of_a_recordings_frames_are_next_to_it(
    database: Database, processor: ObservationProcessor, tmp_path: Path
) -> None:
    media_dir = tmp_path / "media"
    observation_id, pauses = _queue_recording(database.admin_url, media_dir)

    _run_once(database, processor, media_dir)

    assert _observation(database.admin_url, observation_id) == ("done", None)
    pictures = _expected_pictures(database.admin_url, observation_id)
    assert len(pictures) == 2 and _files(media_dir) == pictures
    (recording,) = media_dir.glob("*/*.mp4")
    stills = [read_image(still) for still in BOSTON]
    for name in pictures:
        still, distance = nearest_still(read_image(recording.parent / name), stills)
        frame_ms = int(name.split("_")[1].removesuffix("ms.jpg"))
        assert frame_ms in pauses[still] and distance < 5


def _disconnect_worker(admin_url: str) -> None:
    with psycopg.connect(admin_url) as conn:
        conn.execute(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity"
            " WHERE usename = 'uw_worker' AND datname = current_database()"
        )


def _lock_job(conn: psycopg.Connection[Any]) -> None:
    conn.execute("SELECT 1 FROM jobs FOR UPDATE")


class _ThenDoes:
    """Does something after ``processor`` has processed a file, before the loop goes on."""

    def __init__(self, processor: Processor, action: Callable[[], None]) -> None:
        self._processor = processor
        self._action = action

    def process(self, path: Path) -> Processed:
        processed = self._processor.process(path)
        self._action()
        return processed


def test_a_job_is_not_done_before_its_pictures_are_in_place(
    database: Database, processor: ObservationProcessor, tmp_path: Path
) -> None:
    media_dir = tmp_path / "media"
    observation_id, _ = _queue_recording(database.admin_url, media_dir)

    with psycopg.connect(database.admin_url) as lock:
        # Completing the job has to wait for this lock.
        blocked = _ThenDoes(processor, lambda: _lock_job(lock))
        worker = threading.Thread(target=_run_once, args=(database, blocked, media_dir))
        worker.start()
        deadline = time.monotonic() + 30
        while len(_files(media_dir)) < 2 and time.monotonic() < deadline:
            time.sleep(0.05)
        status, _ = _observation(database.admin_url, observation_id)
        saved = {name for name in _files(media_dir) if name.endswith(".jpg")}
        lock.rollback()
        worker.join()

    assert status == "processing"
    assert saved == _expected_pictures(database.admin_url, observation_id)


def test_a_media_folder_that_cannot_be_written_to_costs_no_readings(
    database: Database, processor: ObservationProcessor, tmp_path: Path, log_lines: LogLines
) -> None:
    media_dir = tmp_path / "media"
    observation_id, _ = _queue_recording(database.admin_url, media_dir)
    # Stands for a read-only or full disk, which can't be had on every platform.
    (media_dir / ".tmp").rmdir()

    _run_once(database, processor, media_dir)

    assert _observation(database.admin_url, observation_id) == ("done", None)
    assert len(_expected_pictures(database.admin_url, observation_id)) == 2, "the readings of both frames are stored"
    assert _files(media_dir) == set()
    warnings = [entry for entry in log_lines.of_job(observation_id) if entry["level"] == "WARN"]
    assert [warning["msg"] for warning in warnings] == ["a frame's picture can't be saved"] * 2
    assert {f"{observation_id}_{w['frame_ms']}ms.jpg" for w in warnings} == _expected_pictures(
        database.admin_url, observation_id
    )


def test_the_folder_of_a_deleted_alliance_is_not_created_again(
    database: Database, processor: ObservationProcessor, tmp_path: Path
) -> None:
    media_dir = tmp_path / "media"
    _queue_recording(database.admin_url, media_dir)
    (recording,) = media_dir.glob("*/*.mp4")

    _run_once(database, _ThenDoes(processor, lambda: shutil.rmtree(recording.parent)), media_dir)

    assert [path.name for path in media_dir.rglob("*")] == [".tmp"]


def test_a_job_done_twice_ends_with_the_same_pictures(
    database: Database, processor: ObservationProcessor, tmp_path: Path
) -> None:
    media_dir = tmp_path / "media"
    observation_id, _ = _queue_recording(database.admin_url, media_dir)

    with pytest.raises(psycopg.OperationalError):
        _run_once(database, _ThenDoes(processor, lambda: _disconnect_worker(database.admin_url)), media_dir)
    first = {file.name: file.read_bytes() for file in media_dir.glob("*/*.jpg")}
    assert len(first) == 2, "the first attempt got as far as the pictures"
    with psycopg.connect(database.admin_url) as conn:
        conn.execute("UPDATE jobs SET lease_expires_at = now() - interval '1 second'")
    _run_once(database, processor, media_dir)

    assert _observation(database.admin_url, observation_id) == ("done", None)
    assert _files(media_dir) == first.keys() == _expected_pictures(database.admin_url, observation_id)
    assert {file.name: file.read_bytes() for file in media_dir.glob("*/*.jpg")} == first


class _Refused:
    """Reads a recording, but with a price that the database can't store."""

    def __init__(self, processor: Processor) -> None:
        self._processor = processor

    def process(self, path: Path) -> Processed:
        processed = self._processor.process(path)
        price = processed.document.readings[0].price
        assert price and processed.pictures
        price.value = 3_000_000_000
        return processed


def test_a_finished_recording_keeps_no_pictures_of_other_frames(
    database: Database, processor: ObservationProcessor, tmp_path: Path
) -> None:
    media_dir = tmp_path / "media"
    observation_id, _ = _queue_recording(database.admin_url, media_dir)
    (recording,) = media_dir.glob("*/*.mp4")
    # From an attempt that broke off and chose its frames differently, such as an older version's.
    recording.with_name(f"{observation_id}_999999ms.jpg").write_bytes(b"old")
    others = "01JE5Q8M3XK2T4V7W9Y0Z1A2B4_999999ms.jpg"
    recording.with_name(others).write_bytes(b"another recording's")

    _run_once(database, processor, media_dir)

    assert _files(media_dir) == _expected_pictures(database.admin_url, observation_id) | {others}


def test_a_recording_that_fails_later_keeps_no_pictures_of_an_earlier_attempt(
    database: Database, processor: ObservationProcessor, tmp_path: Path
) -> None:
    media_dir = tmp_path / "media"
    observation_id, _ = _queue_recording(database.admin_url, media_dir)
    with pytest.raises(psycopg.OperationalError):
        _run_once(database, _ThenDoes(processor, lambda: _disconnect_worker(database.admin_url)), media_dir)
    assert len(_files(media_dir)) == 2, "the first attempt got as far as the pictures"
    with psycopg.connect(database.admin_url) as conn:
        conn.execute("UPDATE jobs SET lease_expires_at = now() - interval '1 second'")

    _run_once(database, _Broken(), media_dir)

    assert _observation(database.admin_url, observation_id)[0] == "failed"
    assert _files(media_dir) == set()


def test_a_recording_whose_document_is_refused_leaves_no_pictures(
    database: Database, processor: ObservationProcessor, tmp_path: Path
) -> None:
    media_dir = tmp_path / "media"
    observation_id, _ = _queue_recording(database.admin_url, media_dir)

    _run_once(database, _Refused(processor), media_dir)

    assert _observation(database.admin_url, observation_id)[0] == "failed"
    assert _files(media_dir) == set()


def test_an_undecodable_video_fails_the_job(database: Database, processor: ObservationProcessor, tmp_path: Path) -> None:
    broken = tmp_path / "broken.mov"
    broken.write_bytes(b"\x00\x00\x00\x14ftypqt  " + bytes(200))
    observation_id = _queue_media(database.admin_url, tmp_path / "media", broken, "video", "video/quicktime")

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        assert JobLoop(conn, processor, tmp_path / "media", worker_id="test-worker").run_once() is True

    assert _observation(database.admin_url, observation_id) == ("failed", "The file can't be read as a video.")
    assert _files(tmp_path / "media") == set()


def test_a_missing_media_file_fails_the_job_without_revealing_paths(
    database: Database, processor: ObservationProcessor, tmp_path: Path
) -> None:
    media_dir = tmp_path / "media"
    observation_id = _queue_screenshot(database.admin_url, media_dir, SCREENSHOT)
    shutil.rmtree(media_dir)

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        assert JobLoop(conn, processor, media_dir, worker_id="test-worker").run_once() is True

    status, error = _observation(database.admin_url, observation_id)
    assert status == "failed" and error, error
    # Members read the error; the worker's folders are none of their business.
    assert str(tmp_path) not in error and "media" not in error, error


def _nothing_read() -> Processed:
    return Processed(ResultDocument(processing_ms=1, language=None, screens=[], cities=[], warnings=[], readings=[]))


class _OversizedPrice:
    """A processor whose document matches the schema but holds a price the database can't store."""

    def process(self, path: Path) -> Processed:
        line = "3000000000 95%"
        reading: dict[str, object] = {
            "city": {"value": "Seville", "raw": "SEVILLE", "confidence": 0.9, "engine": "tessdata_fast"},
            "item": {"value": "Pearls", "raw": "Pearls", "confidence": 0.9, "engine": "tessdata_fast"},
            "price": {"value": 3_000_000_000, "raw": line, "confidence": 0.9, "engine": "tessdata_fast"},
            "price_pct": {"value": 95, "raw": line, "confidence": 0.9, "engine": "tessdata_fast"},
            "stock": None,
            "screen": "sell",
            "partial": False,
            "locations": [{"frame_ms": None, "bbox": [0, 0, 10, 10], "matches": True}],
            "warnings": [],
            "rejected": False,
            "reason": None,
        }
        document = {
            "processing_ms": 1,
            "language": "en",
            "screens": ["sell"],
            "cities": ["Seville"],
            "warnings": [],
            "readings": [reading],
        }
        return Processed(ResultDocument.model_validate(document))


def test_a_document_the_database_cannot_store_fails_the_job(database: Database, tmp_path: Path) -> None:
    media_dir = tmp_path / "media"
    observation_id = _queue_screenshot(database.admin_url, media_dir, SCREENSHOT)

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        loop = JobLoop(conn, _OversizedPrice(), media_dir, worker_id="test-worker")
        assert loop.run_once() is True
        assert loop.run_once() is False, "the failed job should be gone"

    status, error = _observation(database.admin_url, observation_id)
    assert status == "failed" and error, error


class _SlowProcessor:
    """Takes longer than the lease and checks meanwhile that no other worker can take the job."""

    def __init__(self, worker_url: str, seconds: float) -> None:
        self._worker_url = worker_url
        self._seconds = seconds
        self.stolen: object = None

    def process(self, path: Path) -> Processed:
        time.sleep(self._seconds)
        with psycopg.connect(self._worker_url, autocommit=True) as other:
            self.stolen = other.execute("SELECT job_id FROM claim_job('other-worker', '1 minute')").fetchone()
        return _nothing_read()


def test_the_worker_extends_its_lease_while_it_processes(database: Database, tmp_path: Path) -> None:
    media_dir = tmp_path / "media"
    observation_id = _queue_screenshot(database.admin_url, media_dir, SCREENSHOT)
    lease = timedelta(seconds=1)
    slow = _SlowProcessor(database.worker_url, seconds=2.5)

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        assert JobLoop(conn, slow, media_dir, worker_id="test-worker", lease=lease).run_once() is True

    assert slow.stolen is None, "another worker took over the job while it was processed"
    assert _observation(database.admin_url, observation_id) == ("done", None)


def test_a_finished_jobs_log_lines_carry_its_ids(
    database: Database, processor: ObservationProcessor, tmp_path: Path, log_lines: LogLines
) -> None:
    video = tmp_path / "recording.mp4"
    write_video(video, [read_image(SCREENSHOT)])
    observation_id = _queue_media(database.admin_url, tmp_path / "media", video, "video", "video/mp4")

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        assert JobLoop(conn, processor, tmp_path / "media", worker_id="test-worker").run_once() is True

    # The middle line comes from the observation processor, which knows nothing about jobs.
    started, read, finished = log_lines.of_job(observation_id)
    assert started["msg"] == "job started"
    assert "frames to read" in read["msg"]
    assert (finished["msg"], finished["level"], finished["outcome"]) == ("job finished", "INFO", "done")
    assert "trace_id" not in finished, "there is no trace without a tracer"


def test_an_unreadable_files_log_lines_carry_the_jobs_ids(
    database: Database, processor: ObservationProcessor, tmp_path: Path, log_lines: LogLines
) -> None:
    broken = tmp_path / "broken.png"
    broken.write_bytes(b"not an image")
    observation_id = _queue_screenshot(database.admin_url, tmp_path / "media", broken)

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        assert JobLoop(conn, processor, tmp_path / "media", worker_id="test-worker").run_once() is True

    _, unreadable, finished = log_lines.of_job(observation_id)
    assert (unreadable["msg"], unreadable["level"]) == ("the file can't be read", "WARN")
    assert "cannot decode" in unreadable["error"]
    assert (finished["msg"], finished["outcome"]) == ("job finished", "unreadable")


class _Broken:
    """A processor with a bug."""

    def process(self, path: Path) -> Processed:
        raise RuntimeError("first line\nsecond line")


def test_an_internal_errors_log_line_has_the_exception_as_a_field(
    database: Database, tmp_path: Path, log_lines: LogLines
) -> None:
    observation_id = _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT)

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        assert JobLoop(conn, _Broken(), tmp_path / "media", worker_id="test-worker").run_once() is True

    _, failed, finished = log_lines.of_job(observation_id)
    assert (failed["msg"], failed["level"]) == ("processing failed", "ERROR")
    assert failed["exception"].startswith("Traceback")
    assert failed["exception"].endswith("RuntimeError: first line\nsecond line")
    assert (finished["msg"], finished["outcome"]) == ("job finished", "internal_error")


def test_a_refused_documents_log_line_says_why(database: Database, tmp_path: Path, log_lines: LogLines) -> None:
    observation_id = _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT)

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        assert JobLoop(conn, _OversizedPrice(), tmp_path / "media", worker_id="test-worker").run_once() is True

    _, refused, finished = log_lines.of_job(observation_id)
    assert (refused["msg"], refused["level"], refused["sqlstate"]) == ("result document refused", "ERROR", "22003")
    assert "out of range" in refused["error"]
    assert finished["outcome"] == "internal_error"


class _Overtaken:
    """Another worker takes the job over while this processor runs."""

    def __init__(self, admin_url: str) -> None:
        self._admin_url = admin_url

    def process(self, path: Path) -> Processed:
        with psycopg.connect(self._admin_url) as conn:
            conn.execute("UPDATE jobs SET attempts = attempts + 1")
        time.sleep(0.6)  # the lease is extended meanwhile, which fails
        return _nothing_read()


def test_a_job_taken_over_is_logged_with_this_workers_attempt(
    database: Database, tmp_path: Path, log_lines: LogLines
) -> None:
    observation_id = _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT)
    overtaken = _Overtaken(database.admin_url)

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        loop = JobLoop(conn, overtaken, tmp_path / "media", worker_id="test-worker", lease=timedelta(seconds=1))
        assert loop.run_once() is True

    # The middle line comes from the thread that extends the lease.
    _, noticed, finished = log_lines.of_job(observation_id)
    assert (noticed["msg"], noticed["level"]) == ("another worker took over the job while it was processed", "WARN")
    assert (finished["level"], finished["outcome"]) == ("WARN", "taken_over")


class _Disconnected:
    """The database closes the worker's connection while this processor runs."""

    def __init__(self, admin_url: str) -> None:
        self._admin_url = admin_url

    def process(self, path: Path) -> Processed:
        _disconnect_worker(self._admin_url)
        raise ProcessingError("unreadable")


def test_a_connection_lost_during_a_job_is_logged_with_its_ids(
    database: Database, tmp_path: Path, log_lines: LogLines
) -> None:
    observation_id = _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT)

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        loop = JobLoop(conn, _Disconnected(database.admin_url), tmp_path / "media", worker_id="test-worker")
        with pytest.raises(psycopg.OperationalError):
            loop.run_once()

    lost = log_lines.of_job(observation_id)[-1]
    assert (lost["msg"], lost["level"]) == ("the database connection was lost during the job", "WARN")
    assert lost["error"] and "outcome" not in lost


UPLOAD_TRACE, UPLOAD_SPAN = "4bf92f3577b34da6a3ce929d0e0e4736", "00f067aa0ba902b7"
UPLOAD = f"00-{UPLOAD_TRACE}-{UPLOAD_SPAN}-01"
"""The trace context of an upload request, as the server stores it with the job."""


class Traces:
    """The spans of a test's jobs, captured in memory."""

    def __init__(self) -> None:
        self._exporter = InMemorySpanExporter()
        provider = TracerProvider(shutdown_on_exit=False)
        provider.add_span_processor(SimpleSpanProcessor(self._exporter))
        self.tracer = provider.get_tracer("test")

    @property
    def spans(self) -> list[ReadableSpan]:
        """Every span so far, in the order they started."""
        return sorted(self._exporter.get_finished_spans(), key=lambda span: span.start_time or 0)

    def named(self, name: str) -> list[ReadableSpan]:
        return [span for span in self.spans if span.name == name]

    def below(self, parent: ReadableSpan) -> list[str]:
        """The names of the spans directly below ``parent``, sorted."""
        return sorted(s.name for s in self.spans if s.parent and s.parent.span_id == _ids(parent)[1])


@pytest.fixture
def traces() -> Traces:
    return Traces()


def _ids(span: ReadableSpan) -> tuple[int, int]:
    context = span.get_span_context()
    assert context is not None
    return context.trace_id, context.span_id


def _attributes(span: ReadableSpan) -> dict[str, Any]:
    return dict(span.attributes or {})


def _run_traced(database: Database, processor: Processor, media_dir: Path, traces: Traces, **options: Any) -> None:
    """One iteration of the loop, with its spans in ``traces``."""
    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        loop = JobLoop(
            conn, processor, media_dir, "test-worker", engine="tessdata_fast", tracer=traces.tracer, **options
        )
        assert loop.run_once() is True


def test_every_attempt_continues_the_uploads_trace(database: Database, tmp_path: Path, traces: Traces) -> None:
    media_dir = tmp_path / "media"
    observation_id = _queue_screenshot(database.admin_url, media_dir, SCREENSHOT, UPLOAD)
    with psycopg.connect(database.admin_url) as conn:
        conn.execute("UPDATE jobs SET created_at = now() - interval '30 seconds'")

    with pytest.raises(psycopg.OperationalError):
        _run_traced(database, _Disconnected(database.admin_url), media_dir, traces)
    with psycopg.connect(database.admin_url) as conn:
        conn.execute("UPDATE jobs SET lease_expires_at = now() - interval '1 second'")
    _run_traced(database, _Empty(), media_dir, traces)

    first, second = traces.named("job attempt")
    for attempt, number in ((first, 1), (second, 2)):
        assert attempt.parent is not None
        assert f"{_ids(attempt)[0]:032x}" == UPLOAD_TRACE and f"{attempt.parent.span_id:016x}" == UPLOAD_SPAN
        assert _attributes(attempt).items() >= {
            "observation_id": observation_id, "job_id": 1, "attempt": number, "kind": "image", "engine": "tessdata_fast"
        }.items()  # fmt: skip
    # The first attempt lost its connection, so how it ended isn't known.
    assert "outcome" not in _attributes(first) and first.status.status_code is StatusCode.ERROR
    assert _attributes(second)["outcome"] == "done" and second.status.status_code is StatusCode.UNSET

    # Later attempts don't repeat the wait.
    (wait,) = traces.named("wait in queue")
    assert wait.parent is not None and f"{wait.parent.span_id:016x}" == UPLOAD_SPAN
    assert f"{_ids(wait)[0]:032x}" == UPLOAD_TRACE
    # Postgres's clock, which the wait starts by, can differ a little from this one.
    assert wait.start_time and wait.end_time and 29 <= (wait.end_time - wait.start_time) / 1e9 < 60
    assert wait.end_time == first.start_time
    assert _attributes(wait)["observation_id"] == observation_id


@pytest.mark.parametrize("trace_context", [None, "not a trace context"])
def test_a_job_without_a_trace_context_starts_its_own_trace(
    database: Database, tmp_path: Path, traces: Traces, trace_context: str | None
) -> None:
    _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT, trace_context)

    _run_traced(database, _Empty(), tmp_path / "media", traces)

    (attempt,) = traces.named("job attempt")
    assert attempt.parent is None
    assert traces.below(attempt) == ["save result", "wait in queue"]
    assert {_ids(span)[0] for span in traces.spans} == {_ids(attempt)[0]}


def test_an_images_spans_are_its_stages(
    database: Database, processor: ObservationProcessor, tmp_path: Path, traces: Traces
) -> None:
    _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT, UPLOAD)

    _run_traced(database, processor, tmp_path / "media", traces)

    (attempt,) = traces.named("job attempt")
    assert traces.below(attempt) == ["read image", "save result"]
    (image,) = traces.named("read image")
    assert traces.below(image) == ["classify", "load", "ocr", "segment"]
    assert len(traces.spans) == 8, "there are spans besides those and the wait in the queue"
    # Every patch of the image is in the one span, with its time.
    (ocr,) = traces.named("ocr")
    assert _attributes(ocr)["reads"] > 5
    for stage in traces.spans:
        if stage.parent and stage.parent.span_id == _ids(image)[1]:
            assert image.start_time and image.end_time and stage.start_time and stage.end_time
            assert image.start_time <= stage.start_time < stage.end_time <= image.end_time, stage.name


def test_a_videos_spans_are_the_choice_of_frames_and_the_two_steps_of_each_frame(
    database: Database, processor: ObservationProcessor, tmp_path: Path, traces: Traces
) -> None:
    video = tmp_path / "recording.mp4"
    write_video(video, [read_image(IMGS / "Screenshot_20250403-212831.png"), read_image(IMGS / "Screenshot_20250403-212847.png")])
    _queue_media(database.admin_url, tmp_path / "media", video, "video", "video/mp4", UPLOAD)

    _run_traced(database, processor, tmp_path / "media", traces)

    (attempt,) = traces.named("job attempt")
    assert _attributes(attempt)["kind"] == "video"
    assert traces.below(attempt) == [
        "choose frames", "interpret frame", "interpret frame", "read frame", "read frame", "save result"
    ]  # fmt: skip
    (chosen,) = traces.named("choose frames")
    assert _attributes(chosen)["frames"] == 2
    frames = traces.named("read frame")
    first, second = (_attributes(frame)["frame_ms"] for frame in frames)
    assert 0 <= first < second
    for frame in frames:
        assert traces.below(frame) == ["classify", "ocr", "segment"]
    interpreted = traces.named("interpret frame")
    assert [_attributes(frame)["frame_ms"] for frame in interpreted] == [first, second]
    for frame in interpreted:
        assert traces.below(frame) == ["ocr"]


def test_the_fallbacks_reads_are_one_span(database: Database, tmp_path: Path, traces: Traces) -> None:
    engine = build_engine("tessdata_fast")
    # Nothing is that certain, so every patch that isn't cut off is read again.
    pipeline = Pipeline(engine, fallback=engine, min_confidence=1.0)
    _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT, UPLOAD)

    _run_traced(database, ObservationProcessor(pipeline), tmp_path / "media", traces)

    (image,) = traces.named("read image")
    assert traces.below(image) == ["classify", "fallback", "load", "ocr", "segment"]
    (ocr,), (fallback,) = traces.named("ocr"), traces.named("fallback")
    assert 1 < _attributes(fallback)["reads"] <= _attributes(ocr)["reads"]


class _Empty:
    """A processor that reads nothing."""

    def process(self, path: Path) -> Processed:
        return _nothing_read()


class _BrokenEngine:
    """An OCR engine with a bug."""

    name = "broken"

    def read_block(self, image: Image) -> list[TextLine]:
        raise TypeError("a bug in the engine")

    def read_line(self, image: Image, allowlist: str | None = None, white_text: bool = False) -> TextLine | None:
        raise TypeError("a bug in the engine")


def _queue_job_that_ends(database: Database, media_dir: Path, tmp_path: Path, case: str) -> Processor | None:
    """Queue a job for one of the ways it can end. Returns the processor for it; None for the real one."""
    if case.startswith("broken"):
        broken = tmp_path / case
        broken.write_bytes(b"neither an image nor a video")
        kind = "video" if broken.suffix == ".mov" else "image"
        _queue_media(database.admin_url, media_dir, broken, kind, "image/png", UPLOAD)
    else:
        _queue_screenshot(database.admin_url, media_dir, SCREENSHOT, UPLOAD)
    if case == "missing":
        shutil.rmtree(media_dir)
    stand_ins: dict[str, Processor] = {
        "empty": _Empty(), "bug": _Broken(), "ocr bug": ObservationProcessor(Pipeline(_BrokenEngine())),
        "refused": _OversizedPrice(), "overtaken": _Overtaken(database.admin_url),
    }  # fmt: skip
    return stand_ins.get(case)


@pytest.mark.parametrize(
    ("case", "outcome", "failed_spans"),
    [
        ("broken.png", "unreadable", ["job attempt", "load", "read image"]),
        ("broken.mov", "unreadable", ["choose frames", "job attempt"]),
        ("bug", "internal_error", ["job attempt"]),
        ("ocr bug", "internal_error", ["classify", "job attempt", "read image"]),
        ("refused", "internal_error", ["job attempt", "save result"]),
        ("missing", "internal_error", ["job attempt"]),
        ("overtaken", "taken_over", []),
    ],
)
def test_a_jobs_span_tells_how_it_ended(
    database: Database,
    processor: ObservationProcessor,
    tmp_path: Path,
    traces: Traces,
    case: str,
    outcome: str,
    failed_spans: list[str],
) -> None:
    media_dir = tmp_path / "media"
    stand_in = _queue_job_that_ends(database, media_dir, tmp_path, case)

    _run_traced(database, stand_in or processor, media_dir, traces, lease=timedelta(seconds=1))

    (attempt,) = traces.named("job attempt")
    assert _attributes(attempt)["outcome"] == outcome
    failed = [span for span in traces.spans if span.status.status_code is StatusCode.ERROR]
    assert sorted(span.name for span in failed) == failed_spans
    # The texts of errors have paths, and can quote what was read.
    assert all(span.status.description is None and not span.events for span in traces.spans)


def test_spans_have_no_file_names_texts_or_prices(
    database: Database, processor: ObservationProcessor, tmp_path: Path, traces: Traces
) -> None:
    observation_id = _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT, UPLOAD)

    _run_traced(database, processor, tmp_path / "media", traces)

    # Everything but the IDs and times, whose digits can equal a price.
    dump = " ".join(
        f"{span.name} {value}" for span in traces.spans for value in ["", *_attributes(span).values(), *span.events]
    )
    assert observation_id in dump
    with psycopg.connect(database.admin_url) as conn:
        rows = conn.execute("SELECT city, city_raw, item, item_raw, price::text, price_raw, stock_raw FROM readings")
        texts = {text for row in rows for text in row if text}
    assert len(texts) > 10
    for text in {SCREENSHOT.name, SCREENSHOT.stem, f"{observation_id}.png", str(tmp_path), *texts}:
        assert text not in dump


def test_a_jobs_log_lines_carry_its_trace_and_span_id(
    database: Database, tmp_path: Path, log_lines: LogLines, traces: Traces
) -> None:
    observation_id = _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT, UPLOAD)

    # One of the lines comes from the thread that extends the lease.
    _run_traced(database, _Overtaken(database.admin_url), tmp_path / "media", traces, lease=timedelta(seconds=1))

    (attempt,) = traces.named("job attempt")
    lines = log_lines.of_job(observation_id)
    assert len(lines) == 3
    for line in lines:
        assert (line["trace_id"], line["span_id"]) == (UPLOAD_TRACE, f"{_ids(attempt)[1]:016x}")


def test_jobs_are_processed_while_the_collector_cannot_be_reached(database: Database, tmp_path: Path) -> None:
    observation_id = _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT, UPLOAD)
    with closed_port() as address:
        export = TelemetryExport(address)

        with psycopg.connect(database.worker_url, autocommit=True) as conn:
            start = time.monotonic()
            loop = JobLoop(conn, _Empty(), tmp_path / "media", "test-worker", tracer=export.tracer)
            assert loop.run_once() is True
        assert time.monotonic() - start < 2
        export.close()

    assert _observation(database.admin_url, observation_id) == ("done", None)


class Measured:
    """What the worker counted and measured in a test."""

    def __init__(self, engines: Sequence[str] = ("tessdata_fast",)) -> None:
        self._reader = InMemoryMetricReader()
        provider = MeterProvider([self._reader], shutdown_on_exit=False)
        self.sent: list[dict[tuple[object, ...], int]] = []
        """The claims of each time that the metrics were sent at once."""
        self.metrics = WorkerMetrics(
            provider.get_meter("test"), engines, send_now=lambda: self.sent.append(self.values("job.claims"))
        )

    def values(self, name: str) -> dict[tuple[object, ...], Any]:
        """The values of a metric by those of its labels, which are sorted by name.

        A counter's value is a number, a histogram's a data point.
        """
        data = self._reader.get_metrics_data()
        points = [
            point
            for resource in (data.resource_metrics if data else [])
            for scope in resource.scope_metrics
            for metric in scope.metrics
            if metric.name == name
            for point in metric.data.data_points
        ]
        return {
            tuple(value for _, value in sorted((point.attributes or {}).items())): getattr(point, "value", point)
            for point in points
        }

    def counted(self, name: str) -> dict[tuple[object, ...], int]:
        """Like ``values``, without those that are still zero."""
        return {labels: value for labels, value in self.values(name).items() if value}


def _run_measured(database: Database, processor: Processor, media_dir: Path, measured: Measured, **options: Any) -> None:
    """One iteration of the loop, with its metrics in ``measured``."""
    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        loop = JobLoop(conn, processor, media_dir, "test-worker", metrics=measured.metrics, **options)
        assert loop.run_once() is True


@pytest.mark.parametrize(
    ("case", "kind", "outcome"),
    [
        ("empty", "image", "done"),
        ("broken.png", "image", "unreadable"),
        ("broken.mov", "video", "unreadable"),
        ("bug", "image", "internal_error"),
        ("ocr bug", "image", "internal_error"),
        ("refused", "image", "internal_error"),
        ("missing", "image", "internal_error"),
        ("overtaken", "image", "taken_over"),
    ],
)
def test_an_attempt_counts_under_its_outcome(
    database: Database, processor: ObservationProcessor, tmp_path: Path, case: str, kind: str, outcome: str
) -> None:
    measured = Measured()
    stand_in = _queue_job_that_ends(database, tmp_path / "media", tmp_path, case)

    _run_measured(database, stand_in or processor, tmp_path / "media", measured, lease=timedelta(seconds=1))

    assert measured.counted("job.attempts") == {(kind, outcome): 1}
    # Only finished jobs are timed: the others can end early, or late.
    assert measured.values("job.duration").keys() == ({(kind,)} if outcome == "done" else set())


def test_claims_are_counted_by_attempt_also_when_their_end_is_unknown(database: Database, tmp_path: Path) -> None:
    measured = Measured()
    media_dir = tmp_path / "media"
    _queue_screenshot(database.admin_url, media_dir, SCREENSHOT)

    with pytest.raises(psycopg.OperationalError):
        _run_measured(database, _Disconnected(database.admin_url), media_dir, measured)
    assert measured.counted("job.claims") == {(1,): 1}
    assert measured.counted("job.attempts") == {}

    with psycopg.connect(database.admin_url) as conn:
        conn.execute("UPDATE jobs SET lease_expires_at = now() - interval '1 second'")
    _run_measured(database, _Empty(), media_dir, measured)
    assert measured.counted("job.claims") == {(1,): 1, (2,): 1}
    assert measured.counted("job.attempts") == {("image", "done"): 1}


def test_the_last_attempt_is_reported_before_the_job_can_kill_the_worker(database: Database, tmp_path: Path) -> None:
    measured = Measured()
    assert measured.sent == [{(1,): 0, (2,): 0, (3,): 0}], "without the zeros, the first claim is no increase"
    media_dir = tmp_path / "media"
    _queue_screenshot(database.admin_url, media_dir, SCREENSHOT)

    for attempt in (1, 2, 3):
        with pytest.raises(psycopg.OperationalError):
            _run_measured(database, _Disconnected(database.admin_url), media_dir, measured)
        assert len(measured.sent) == (2 if attempt == 3 else 1)
        with psycopg.connect(database.admin_url) as conn:
            conn.execute("UPDATE jobs SET lease_expires_at = now() - interval '1 second'")

    assert measured.sent[1] == {(1,): 1, (2,): 1, (3,): 1}


def test_a_jobs_duration_is_in_seconds(database: Database, tmp_path: Path) -> None:
    measured = Measured()
    _queue_screenshot(database.admin_url, tmp_path / "media", SCREENSHOT)

    _run_measured(database, _SlowProcessor(database.worker_url, seconds=0.5), tmp_path / "media", measured)

    duration = measured.values("job.duration")[("image",)]
    assert duration.count == 1 and 0.5 <= duration.sum < 10


def test_counters_start_at_zero() -> None:
    measured = Measured(["tessdata_fast", "rapidocr"])

    assert measured.values("job.attempts") == {
        (kind, outcome): 0
        for kind in ("image", "video")
        for outcome in ("done", "unreadable", "internal_error", "taken_over")
    }
    assert measured.values("job.claims") == {(1,): 0, (2,): 0, (3,): 0}
    assert measured.values("ocr.reads") == {("tessdata_fast",): 0, ("rapidocr",): 0}
    assert measured.values("ocr.fallback.reads") == {
        (trigger,): 0 for trigger in ("no_text", "unparsed", "invalid", "low_confidence", "title_bar", "button_labels")
    }


class _Engine:
    """``tessdata_fast`` under another name. It counts its reads and can be made to spoil them."""

    def __init__(self, name: str, spoil: Callable[[TextLine], TextLine | None] = lambda line: line) -> None:
        self.name = name
        self.reads = 0
        self._engine = build_engine("tessdata_fast")
        self._spoil = spoil

    def read_block(self, image: Image) -> list[TextLine]:
        self.reads += 1
        return [spoilt for line in self._engine.read_block(image) if (spoilt := self._spoil(line))]

    def read_line(self, image: Image, allowlist: str | None = None, white_text: bool = False) -> TextLine | None:
        self.reads += 1
        line = self._engine.read_line(image, allowlist, white_text)
        return line and self._spoil(line)


def _measured_with(database: Database, tmp_path: Path, file: Path, kind: str, first: _Engine, second: _Engine) -> Measured:
    """What reading ``file`` with the two engines gives."""
    measured = Measured([first.name, second.name])
    _queue_media(database.admin_url, tmp_path / "media", file, kind, "image/png")
    processor = ObservationProcessor(Pipeline(first, fallback=second, min_confidence=0.5))
    _run_measured(database, processor, tmp_path / "media", measured)
    assert measured.counted("job.attempts") == {(kind, "done"): 1}
    return measured


def test_reads_are_counted_by_engine_with_their_confidence(database: Database, tmp_path: Path) -> None:
    first, second = _Engine("first"), _Engine("second")

    measured = _measured_with(database, tmp_path, SCREENSHOT, "image", first, second)

    assert measured.values("ocr.reads") == {("first",): first.reads, ("second",): second.reads}
    assert first.reads > 5
    confidence = measured.values("ocr.confidence")[("first",)]
    # The labels that tell which screen it is aren't rated.
    assert 5 < confidence.count < first.reads
    assert 0.5 < confidence.sum / confidence.count <= 1 and confidence.max <= 1


@pytest.mark.parametrize(
    ("trigger", "spoil"),
    [
        ("no_text", lambda line: None),
        ("unparsed", lambda line: replace(line, text="~")),
        ("invalid", lambda line: replace(line, text=re.sub(r"\d+%", "999%", line.text))),
        ("low_confidence", lambda line: replace(line, confidence=0.3)),
    ],
)
def test_fallback_reads_are_counted_by_their_trigger(
    database: Database, tmp_path: Path, trigger: str, spoil: Callable[[TextLine], TextLine | None]
) -> None:
    second = _Engine("second")

    measured = _measured_with(database, tmp_path, SCREENSHOT, "image", _Engine("first", spoil), second)

    triggers = measured.counted("ocr.fallback.reads")
    # The classifier reads both buttons again when they say nothing it knows.
    buttons = 2 if trigger in ("no_text", "unparsed") else 0
    assert triggers.pop(("button_labels",), 0) == buttons
    assert triggers.keys() == {(trigger,)}
    assert triggers[(trigger,)] + buttons == second.reads


def test_the_second_read_of_a_title_bar_is_counted(database: Database, tmp_path: Path) -> None:
    first, second = _Engine("first", lambda line: None), _Engine("second")

    measured = _measured_with(database, tmp_path, IMGS / "turkish_products_info.jpg", "image", first, second)

    triggers = measured.counted("ocr.fallback.reads")
    assert triggers[("title_bar",)] == 1
    assert sum(triggers.values()) == second.reads


def test_the_time_of_each_stage_is_measured_once_per_image_or_frame(database: Database, tmp_path: Path) -> None:
    video = tmp_path / "recording.mp4"
    write_video(video, [read_image(IMGS / "Screenshot_20250403-212831.png"), read_image(IMGS / "Screenshot_20250403-212847.png")])

    measured = _measured_with(
        database, tmp_path, video, "video", _Engine("first", lambda line: None), _Engine("second")
    )

    stages = measured.values("ocr.stage.duration")
    assert {stage: value.count for (stage,), value in stages.items()} == {
        "classify": 2, "segment": 2, "ocr": 2, "fallback": 2
    }  # fmt: skip
    assert 0 < stages[("ocr",)].sum < measured.values("job.duration")[("video",)].sum
