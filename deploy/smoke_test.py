"""End-to-end smoke test of a running Compose stack: upload a screenshot, see its prices.

    python deploy/smoke_test.py https://uw.example.org
    python deploy/smoke_test.py https://localhost --insecure   # DOMAIN=localhost: Caddy's local CA
    python deploy/smoke_test.py https://localhost --insecure --video recording.mp4

It creates a throwaway alliance, uploads a tracked screenshot with the member token (without
its capture time, so that it counts for the current price cycle), polls
the observation until the worker has finished it, and checks that GET /prices shows prices
from it, valid until the next reset. With ``--video``, it does the same for a screen
recording, which must have no capture time either (``worker/tests/videos.py`` writes one
from the tracked screenshots). Exits 0 on success, 1 on failure. Standard library only.
"""

import argparse
import json
import ssl
import struct
import sys
import time
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.error import HTTPError
from urllib.request import Request, urlopen

SCREENSHOT = Path(__file__).resolve().parents[1] / "worker" / "tests" / "imgs" / "Screenshot_20251103-174706.png"


class Client:
    def __init__(self, base: str, insecure: bool) -> None:
        self.base = base.rstrip("/") + "/api/v1"
        self.context = ssl._create_unverified_context() if insecure else None
        self.token = ""

    def call(self, method: str, path: str, body: bytes | None = None, content_type: str = "") -> Any:
        headers = {"Accept": "application/json"}
        if content_type:
            headers["Content-Type"] = content_type
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        request = Request(self.base + path, data=body, method=method, headers=headers)
        try:
            with urlopen(request, context=self.context, timeout=60) as response:
                return json.load(response)
        except HTTPError as exc:
            raise SystemExit(f"FAIL {method} {path}: {exc.code} {exc.read().decode(errors='replace')}") from exc


def multipart(field: str, name: str, data: bytes) -> tuple[bytes, str]:
    boundary = uuid.uuid4().hex
    head = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"; filename="{name}"\r\n'
        "Content-Type: application/octet-stream\r\n\r\n"
    ).encode()
    return head + data + f"\r\n--{boundary}--\r\n".encode(), f"multipart/form-data; boundary={boundary}"


def without_exif(png: bytes) -> bytes:
    """The PNG without its eXIf chunk, which holds the capture time."""
    out, pos = [png[:8]], 8
    while pos < len(png):
        (length,) = struct.unpack(">I", png[pos : pos + 4])
        end = pos + 12 + length
        if png[pos + 4 : pos + 8] != b"eXIf":
            out.append(png[pos:end])
        pos = end
    return b"".join(out)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("base_url", help="e.g. https://uw.example.org")
    parser.add_argument("--insecure", action="store_true", help="don't verify the certificate")
    parser.add_argument("--timeout", type=float, default=180, help="seconds to wait for processing")
    parser.add_argument("--video", type=Path, help="also upload this screen recording (MP4 or MOV)")
    args = parser.parse_args()
    client = Client(args.base_url, args.insecure)

    alliance = client.call(
        "POST", "/alliances", json.dumps({"name": "Smoke test"}).encode(), "application/json"
    )
    client.token = alliance["member_url"].split("#", 1)[1]
    print(f"created alliance {alliance['id']}")

    files = [(SCREENSHOT.name, without_exif(SCREENSHOT.read_bytes()))]
    if args.video:
        files.append((args.video.name, args.video.read_bytes()))
    for name, data in files:
        if not upload_and_check(client, name, data, args.timeout):
            return 1
    print("OK")
    return 0


def upload_and_check(client: Client, name: str, data: bytes, timeout: float) -> bool:
    """Upload one file, wait until it's processed, and check that its prices are current."""
    body, content_type = multipart("files", name, data)
    upload = client.call("POST", "/uploads", body, content_type)
    entry = upload["observations"][0]
    if entry.get("status") != "queued":
        print(f"FAIL upload: {entry}")
        return False
    oid = entry["id"]
    print(f"uploaded {name} as observation {oid}")

    deadline = time.monotonic() + timeout
    while True:
        observation = client.call("GET", f"/observations/{oid}")
        if observation["status"] in ("done", "failed") or time.monotonic() > deadline:
            break
        time.sleep(2)
    if observation["status"] != "done":
        print(f"FAIL observation is {observation['status']}: {observation.get('error')}")
        return False
    accepted = [r for r in observation["readings"] if r["status"] != "rejected"]
    print(f"observation done in {observation['processing_ms']} ms: {len(observation['readings'])} readings, "
          f"{len(accepted)} accepted, cities {observation['cities']}")

    prices = client.call("GET", "/prices")
    ours = [p for p in prices["prices"] if (p.get("price_source") or {}).get("observation_id") == oid]
    if not ours:
        print(f"FAIL no prices from observation {oid}: {prices}")
        return False
    valid_until = datetime.fromisoformat(prices["valid_until"])
    if not datetime.now(UTC) < valid_until <= datetime.now(UTC) + timedelta(days=1):
        print(f"FAIL valid_until {prices['valid_until']} isn't the next reset")
        return False
    for p in ours:
        print(f"  {p['city']:<12} {p['item']:<12} {p['price']:>6} {p['price_pct']:>4}%  stock {p['current_stock']}")
    print(f"{len(ours)} prices, valid until {prices['valid_until']}")
    return True


if __name__ == "__main__":
    sys.exit(main())
