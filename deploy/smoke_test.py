"""End-to-end smoke test of a running Compose stack: upload a screenshot, see its prices.

    python deploy/smoke_test.py https://uw.example.org
    python deploy/smoke_test.py https://localhost --insecure   # DOMAIN=localhost: Caddy's local CA
    python deploy/smoke_test.py https://localhost --insecure --video recording.mp4
    python deploy/smoke_test.py https://localhost --insecure --logs   # on the stack's host

It creates a throwaway alliance, uploads a tracked screenshot with the member token (without
its capture time, so that it counts for the current price cycle), polls
the observation until the worker has finished it, and checks that GET /prices shows prices
from it, valid until the next reset. With ``--video``, it does the same for a screen
recording, which must have no capture time either (``worker/tests/videos.py`` writes one
from the tracked screenshots). Then it checks that GET /healthz says that the database and
the workers are up.

With ``--logs``, it also checks the logs of the stack through ``docker compose``: every
container's log files are limited, every line of the workers is a JSON object, Caddy's output
has no personal data, and Caddy's full log has it, but no token. It breaks off some uploads
for that.

Exits 0 on success, 1 on failure. Standard library only.
"""

import argparse
import json
import re
import socket
import ssl
import struct
import subprocess
import sys
import time
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

SCREENSHOT = Path(__file__).resolve().parents[1] / "worker" / "tests" / "imgs" / "Screenshot_20251103-174706.png"


# In every request, so that this run's lines can be found in Caddy's full log.
USER_AGENT = f"uw-smoke-test/{uuid.uuid4().hex}"

# An IPv4 address, or an IPv6 address the way Go writes it in front of a port.
ADDRESS = re.compile(r"\d+(\.\d+){3}|\[[0-9a-f:.]+\]")

LOG_LIMIT = {"Type": "json-file", "Config": {"max-size": "10m", "max-file": "5"}}


class Client:
    def __init__(self, base: str, insecure: bool) -> None:
        self.base = base.rstrip("/") + "/api/v1"
        self.context = ssl._create_unverified_context() if insecure else None
        self.token = ""

    def call(self, method: str, path: str, body: bytes | None = None, content_type: str = "") -> Any:
        headers = {"Accept": "application/json", "User-Agent": USER_AGENT}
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
    parser.add_argument("--logs", action="store_true", help="also check the logs, with docker compose")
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
    if not check_health(client):
        return 1
    if args.logs and not (check_log_limits() and check_worker_logs() and check_caddy_logs(client)):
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


def check_health(client: Client) -> bool:
    """The health check, outside the API and without a token, says that everything is up."""
    url = urlsplit(client.base)._replace(path="/healthz").geturl()
    try:
        with urlopen(Request(url, headers={"User-Agent": USER_AGENT}), context=client.context, timeout=60) as response:
            body = response.read().decode(errors="replace")
    except HTTPError as exc:
        print(f"FAIL GET /healthz: {exc.code} {exc.read().decode(errors='replace')}")
        return False
    try:
        health = json.loads(body)
    except ValueError:
        health = None
    if health != {"database": "ok", "workers": "ok"}:
        print(f"FAIL GET /healthz: {body}")
        return False
    print("the database and the workers are up")
    return True


def docker(*args: str) -> str:
    return subprocess.run(["docker", *args], check=True, stdout=subprocess.PIPE, encoding="utf-8").stdout


def compose(*args: str) -> str:
    return docker("compose", *args)


def check_log_limits() -> bool:
    """Every service has a container, and every container has the log limit."""
    containers = json.loads(docker("inspect", *compose("ps", "--all", "--quiet").split()))
    missing = set(compose("config", "--services").split()) - {
        c["Config"]["Labels"]["com.docker.compose.service"] for c in containers
    }
    if missing:
        print(f"FAIL no container of {sorted(missing)}")
        return False
    for container in containers:
        if container["HostConfig"]["LogConfig"] != LOG_LIMIT:
            print(f"FAIL log limit of {container['Name']}: {container['HostConfig']['LogConfig']}")
            return False
    print(f"{len(containers)} containers have the log limit")
    return True


def check_worker_logs() -> bool:
    """Every line of the workers is a JSON object, and the line of a finished job has its IDs."""
    finished = 0
    lines = compose("logs", "--no-log-prefix", "worker").splitlines()
    for line in lines:
        try:
            entry = json.loads(line)
        except ValueError:
            entry = None
        if not isinstance(entry, dict) or not entry.keys() >= {"time", "level", "msg"}:
            print(f"FAIL not a log line in the shared format: {line}")
            return False
        if entry.get("outcome") == "done" and entry.keys() >= {"job_id", "attempt", "observation_id"}:
            finished += 1
    if not finished:
        print("FAIL the workers' log has no finished job")
        return False
    print(f"the workers' log has {len(lines)} lines in the shared format, {finished} finished jobs")
    return True


def check_caddy_logs(client: Client) -> bool:
    """Caddy's output has no personal data. Its full log has it. Neither has the token."""
    # The other ways a token gets into a request: a media URL, the page such a URL was opened
    # from, and the redirect from HTTP. The redirect is requested inside the container, so that
    # it works on any published port. Whether wget can follow it doesn't matter.
    page = f"{client.base}/prices?token={client.token}"
    with urlopen(
        Request(page, headers={"User-Agent": USER_AGENT, "Referer": page}), context=client.context, timeout=60
    ):
        pass
    compose(
        "exec", "-T", "caddy", "sh", "-c", 'wget -q -O /dev/null -U "$1" --header "Host: $2" "$3" 2>/dev/null || true',
        "sh", USER_AGENT, urlsplit(client.base).hostname or "", f"http://127.0.0.1/?token={client.token}",
    )  # fmt: skip

    # A broken-off upload is logged with an error text that names addresses, but only when Caddy
    # notices it in one of two possible ways, which is left to chance.
    ours: list[dict[str, Any]] = []
    for _ in range(5):
        for _ in range(20):
            break_off_upload(client)
        time.sleep(1)
        read_all = "cd /var/log/caddy; zcat full-*.gz 2>/dev/null; cat full.log"
        full = compose("exec", "-T", "caddy", "sh", "-c", read_all)
        ours = [json.loads(line) for line in full.splitlines() if USER_AGENT in line]
        if any(ADDRESS.search(line.get("error", "")) for line in ours):
            break
    else:
        print("FAIL no error text in Caddy's full log has an address")
        return False
    if not any(line.get("status") == 308 for line in ours):
        print("FAIL the redirect from HTTP isn't in Caddy's full log")
        return False
    # Without the requests from inside the container.
    addresses = {line["request"]["remote_ip"] for line in ours} - {"127.0.0.1", "::1"}
    if not addresses:
        print("FAIL the client's address isn't in Caddy's full log")
        return False

    output = compose("logs", "--no-log-prefix", "caddy")
    requests = [line for line in output.splitlines() if '"request":' in line]
    if len(requests) < len(ours) or not any("REMOVED" in line for line in requests):
        print("FAIL Caddy's output lacks requests of this run or their error texts")
        return False
    for line in requests:
        entry = json.loads(line)
        if entry["request"].keys() & {"remote_ip", "remote_port", "client_ip", "headers"} or "resp_headers" in entry:
            print(f"FAIL Caddy's output has an address, a port or headers: {line}")
            return False
        # Whether an error names the client or only Caddy and the server is left to chance, too.
        if ADDRESS.search(entry.get("error", "")):
            print(f"FAIL Caddy's output has an address in an error text: {line}")
            return False
    for address in addresses:
        if re.search(rf"(?<!\d){re.escape(address)}(?!\d)", output):
            print(f"FAIL Caddy's output has the client's address {address}")
            return False
    if USER_AGENT in output:
        print("FAIL Caddy's output has the browser name")
        return False
    for name, text in (("output", output), ("full log", full)):
        if client.token in text:
            print(f"FAIL Caddy's {name} has the token")
            return False
    print(f"Caddy's full log has {len(ours)} lines of this run from {sorted(addresses)}, its output has no address")
    return True


def break_off_upload(client: Client) -> None:
    """Send the first part of an upload, then reset the connection."""
    url = urlsplit(client.base)
    assert url.hostname
    context = client.context or ssl.create_default_context()
    raw = socket.create_connection((url.hostname, url.port or 443), timeout=60)
    with context.wrap_socket(raw, server_hostname=url.hostname) as connection:
        connection.sendall(
            f"POST {url.path}/uploads HTTP/1.1\r\nHost: {url.netloc}\r\nUser-Agent: {USER_AGENT}\r\n"
            f"Authorization: Bearer {client.token}\r\nContent-Length: 1000000\r\n"
            "Content-Type: multipart/form-data; boundary=x\r\n\r\n"
            '--x\r\nContent-Disposition: form-data; name="files"; filename="x.png"\r\n\r\n'.encode()
            + bytes(100_000)
        )
        # Linger for 0 seconds: closing sends a reset instead of a regular end.
        linger = struct.pack("hh" if sys.platform == "win32" else "ii", 1, 0)
        connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, linger)


if __name__ == "__main__":
    sys.exit(main())
