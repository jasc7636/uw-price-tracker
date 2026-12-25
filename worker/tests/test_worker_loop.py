"""The job loop against a real Postgres with the server's schema.

Needs ``TEST_DATABASE_URL`` (a Postgres server and a user allowed to create databases and
roles, like the server's tests), Go (the server's ``migrate`` command creates the schema and
the worker role) and the ``tessdata_fast`` engine. Skipped with a reason otherwise.
"""

import io
import logging
import os
import secrets
import shutil
import subprocess
import time
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest

from conftest import IMGS, REPO_ROOT, log_entries, requires_engine
from videos import read_image, write_video
from uncharted_waters_ocr.json_log import json_handler
from uncharted_waters_ocr.observation import ObservationProcessor, ProcessingError
from uncharted_waters_ocr.result_document import ResultDocument
from uncharted_waters_ocr.worker import JobLoop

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


def _queue_screenshot(admin_url: str, media_dir: Path, image: Path) -> str:
    """Store ``image`` like an upload would and queue its job; returns the observation id."""
    return _queue_media(admin_url, media_dir, image, "image", "image/png")


def _queue_media(admin_url: str, media_dir: Path, file: Path, kind: str, content_type: str) -> str:
    """Store ``file`` like an upload would and queue its job; returns the observation id."""
    alliance_id = "01JE5NX4D7QH6B2C9F0G1J3K5M"
    observation_id = "01JE5Q8M3XK2T4V7W9Y0Z1A2B3"
    media_path = f"{alliance_id}/{observation_id}{file.suffix}"
    (media_dir / alliance_id).mkdir(parents=True)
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
        conn.execute("INSERT INTO jobs (observation_id, alliance_id) VALUES (%s, %s)", (observation_id, alliance_id))
    return observation_id


@pytest.fixture(scope="module")
def processor() -> ObservationProcessor:
    """The observation processor as the worker builds it, with the tessdata_fast engine."""
    from uncharted_waters_ocr.ocr import build_engine
    from uncharted_waters_ocr.pipeline import Pipeline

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
        status, error, cities = conn.execute(
            "SELECT status, error, cities FROM observations WHERE id = %s", (observation_id,)
        ).fetchone() or (None, None, None)
        readings = conn.execute(
            "SELECT count(*) FILTER (WHERE NOT rejected) FROM readings WHERE observation_id = %s", (observation_id,)
        ).fetchone()
        jobs = conn.execute("SELECT count(*) FROM jobs").fetchone()
    assert (status, error) == ("done", None)
    assert cities, "the screenshot shows a city"
    assert readings is not None and readings[0] > 0, "the screenshot has accepted readings"
    assert jobs == (0,)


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
            "SELECT item, frame_ms FROM readings WHERE observation_id = %s AND NOT rejected", (observation_id,)
        ).fetchall()
    assert (status, error) == ("done", None)
    assert cities == ["Boston"]
    goods = [item for item, _ in rows]
    assert "Pearls" in goods and len(goods) == len(set(goods)), goods
    assert all(frame_ms is not None for _, frame_ms in rows)


def test_an_undecodable_video_fails_the_job(database: Database, processor: ObservationProcessor, tmp_path: Path) -> None:
    broken = tmp_path / "broken.mov"
    broken.write_bytes(b"\x00\x00\x00\x14ftypqt  " + bytes(200))
    observation_id = _queue_media(database.admin_url, tmp_path / "media", broken, "video", "video/quicktime")

    with psycopg.connect(database.worker_url, autocommit=True) as conn:
        assert JobLoop(conn, processor, tmp_path / "media", worker_id="test-worker").run_once() is True

    assert _observation(database.admin_url, observation_id) == ("failed", "The file can't be read as a video.")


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


class _OversizedPrice:
    """A processor whose document matches the schema but holds a price the database can't store."""

    def process(self, path: Path) -> ResultDocument:
        line = "3000000000 95%"
        reading: dict[str, object] = {
            "city": {"value": "Seville", "raw": "SEVILLE", "confidence": 0.9, "engine": "tessdata_fast"},
            "item": {"value": "Pearls", "raw": "Pearls", "confidence": 0.9, "engine": "tessdata_fast"},
            "price": {"value": 3_000_000_000, "raw": line, "confidence": 0.9, "engine": "tessdata_fast"},
            "price_pct": {"value": 95, "raw": line, "confidence": 0.9, "engine": "tessdata_fast"},
            "stock": None,
            "screen": "sell",
            "partial": False,
            "location": {"frame_ms": None, "bbox": [0, 0, 10, 10]},
            "warnings": [],
            "rejected": False,
            "reason": None,
        }
        return ResultDocument.model_validate(
            {"processing_ms": 1, "screens": ["sell"], "cities": ["Seville"], "warnings": [], "readings": [reading]}
        )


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

    def process(self, path: Path) -> ResultDocument:
        time.sleep(self._seconds)
        with psycopg.connect(self._worker_url, autocommit=True) as other:
            self.stolen = other.execute("SELECT job_id FROM claim_job('other-worker', '1 minute')").fetchone()
        return ResultDocument.model_validate(
            {"processing_ms": 1, "screens": [], "cities": [], "warnings": [], "readings": []}
        )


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

    def process(self, path: Path) -> ResultDocument:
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

    def process(self, path: Path) -> ResultDocument:
        with psycopg.connect(self._admin_url) as conn:
            conn.execute("UPDATE jobs SET attempts = attempts + 1")
        time.sleep(0.6)  # the lease is extended meanwhile, which fails
        return ResultDocument.model_validate(
            {"processing_ms": 1, "screens": [], "cities": [], "warnings": [], "readings": []}
        )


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

    def process(self, path: Path) -> ResultDocument:
        with psycopg.connect(self._admin_url) as conn:
            conn.execute(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity"
                " WHERE usename = 'uw_worker' AND datname = current_database()"
            )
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
