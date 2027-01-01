"""End-to-end smoke test of a running Compose stack: upload a screenshot, see its prices.

    python deploy/smoke_test.py https://uw.example.org
    python deploy/smoke_test.py https://localhost --insecure   # DOMAIN=localhost: Caddy's local CA
    python deploy/smoke_test.py https://localhost --insecure --video recording.mp4
    python deploy/smoke_test.py https://localhost --insecure --logs   # on the stack's host
    python deploy/smoke_test.py https://localhost --insecure --logs --addresses 192.0.2.1 2001:db8:1::1 ...
    python deploy/smoke_test.py https://localhost --insecure --observability   # with compose.smoke.yaml
    python deploy/smoke_test.py https://localhost --insecure --logs --web-hosting   # with compose.web-hosting.yaml

It creates a throwaway alliance, uploads a tracked screenshot with the member token (without
its capture time, so that it counts for the current price cycle), polls
the observation until the worker has finished it, and checks that GET /prices shows prices
from it, valid until the next reset. With ``--video``, it does the same for a screen
recording, which must have no capture time either (``worker/tests/videos.py`` writes one
from the tracked screenshots), loads the picture of one of its readings and the one at its
``preview_url``, and plays it from the middle. It also checks that the web app loads, that the
alliance's links have the domain of the given address, and that GET /healthz says that the
database and the workers are up.

With ``--logs``, it also checks the logs of the stack through ``docker compose``: every
container's log files are limited, every line of the workers is a JSON object, Caddy's output
has no personal data, and Caddy's full log has it, but no token. It breaks off some uploads
for that.

With ``--addresses``, which needs ``--logs``, it also reaches the stack over these addresses of its host, each time with
the same address as the client: Caddy's full log has the client's own address and not one of
Docker's, and the limit on new alliances counts IPv6 clients by their /64 network. Headers with a
faked address change neither. It needs an
IPv4 address, two IPv6 addresses of one /64 network and one of another. The README says how to
give them to the host. This works on Linux only: Docker Desktop passes connections on itself.

With ``--observability``, it checks what the collector sends, in a stack that runs with
observability on and ``compose.smoke.yaml``, whose stand-in for Grafana Cloud records what it
receives: the logs of all four services arrive without personal data, and so does the trace of
a request, with its database queries. The upload of the screenshot is a single trace, from the
request to the worker's saved result. The Docker proxy refuses everything but reading, the
collector can't read the environment file or the uploads, and an upload is processed while the
stand-in is stopped. Every query of the dashboards in ``deploy/grafana/dashboards`` returns
data, the alert rules can be evaluated and their metrics arrive, every worker sends metrics,
the statistics of database queries have placeholders instead of values, and there are fewer than
5,000 series. Metrics are collected once a minute, so that takes up to three minutes. The stack
needs ``MONITOR_DB_PASSWORD``.

With ``--web-hosting``, which needs ``--logs``, the stack runs with ``compose.web-hosting.yaml``,
whose Apache is a stand-in for the web hosting, with the template of the ``.htaccess``. Everything
above then goes through Apache, and the screen recording is sent in chunks, so
``UPLOAD_CHUNK_BYTES`` has to be smaller than it. It also checks that Caddy refuses requests that
didn't come through Apache, that Apache forwards addresses unchanged but no certificate checks,
that it redirects to HTTPS, and that the shared secret is in no log.

Exits 0 on success, 1 on failure. Standard library only.
"""

import argparse
import functools
import http.client
import ipaddress
import json
import re
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import time
import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, NamedTuple
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit
from urllib.request import HTTPSHandler, Request, build_opener, urlopen

SCREENSHOT = Path(__file__).resolve().parents[1] / "worker" / "tests" / "imgs" / "Screenshot_20251103-174706.png"


# In every request, so that this run's lines can be found in Caddy's full log.
USER_AGENT = f"uw-smoke-test/{uuid.uuid4().hex}"

# An IPv4 address, or an IPv6 address the way Go writes it in front of a port.
ADDRESS = re.compile(r"\d+(\.\d+){3}|\[[0-9a-f:.]+\]")

# What the collector may pass on of a line of Caddy.
CADDY_FIELDS = {"ts", "level", "msg", "method", "host", "path", "status", "size", "duration", "error"}

DASHBOARDS = Path(__file__).resolve().parent / "grafana" / "dashboards"

# Metrics that dashboards or alert rules use but that can't occur in this test. Dashboard queries
# with them aren't run. probe_success is from Grafana Cloud's check from outside.
METRICS_NOT_IN_CI = {"probe_success"}

# The label with an alert rule's fixed ID, which Grafana needs to recognise it at the next import.
RULE_ID = "__grafana_alert_rule_uid__"

# Half of what Grafana Cloud's free plan allows.
MAX_SERIES = 5000

# What Grafana puts in for its own variables. Metrics are collected once a minute.
GRAFANA_VARIABLES = {"__rate_interval": "4m", "__range": "1h"}

# Everything mounted into the collector. Only its own volume is writable.
COLLECTOR_MOUNTS = {
    "/etc/alloy/config.alloy": False,
    "/etc/alloy/start-alloy.sh": False,
    "/var/lib/alloy/data": True,
}

# The headers in which the web hosting tells Caddy the shared secret and the client's address.
SECRET_HEADER = "X-Web-Hosting-Secret"
CLIENT_HEADER = "X-Web-Hosting-Client"

# What a client could send to pass as another one. The address is reserved for documentation.
FAKED_HEADERS = {CLIENT_HEADER: "198.51.100.7", "X-Forwarded-For": "198.51.100.7", SECRET_HEADER: "0" * 64}

CERTIFICATE_CHECK = "/.well-known/acme-challenge/"

NEW_ALLIANCE = json.dumps({"name": "Smoke test"}).encode()

IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address

LOG_LIMIT = {"Type": "json-file", "Config": {"max-size": "10m", "max-file": "5"}}


class Client:
    """A client of the stack. With ``address``, one of this host's own, it connects to this address and from it."""

    def __init__(self, base: str, insecure: bool, address: IPAddress | None = None) -> None:
        self.origin = base
        self.insecure = insecure
        self.address = address
        self.base = base.rstrip("/") + "/api/v1"
        self.context = ssl._create_unverified_context() if insecure else ssl.create_default_context()
        self.opener = build_opener(AddressHandler(self) if address else HTTPSHandler(context=self.context))
        self.token = ""

    def open(self, request: Request) -> Any:
        request.add_header("User-Agent", USER_AGENT)
        return self.opener.open(request, timeout=60)

    def connect(self) -> ssl.SSLSocket:
        url = urlsplit(self.base)
        assert url.hostname
        own = str(self.address) if self.address else None
        raw = socket.create_connection(
            (own or url.hostname, url.port or 443), timeout=60, source_address=(own, 0) if own else None
        )
        return self.context.wrap_socket(raw, server_hostname=url.hostname)

    def url(self, path: str, query: str = "") -> str:
        """A URL outside the API."""
        return urlsplit(self.base)._replace(path=path, query=query).geturl()

    def call(
        self, method: str, path: str, body: bytes | None = None, content_type: str = "", refusal: int = 0,
        extra_headers: dict[str, str] | None = None,
    ) -> Any:  # fmt: skip
        """The answer, None if it has no body or its status is ``refusal``. Any other error ends the test."""
        headers = {"Accept": "application/json", **(extra_headers or {})}
        if content_type:
            headers["Content-Type"] = content_type
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        request = Request(self.base + path, data=body, method=method, headers=headers)
        try:
            with self.open(request) as response:
                return None if response.status == 204 else json.load(response)
        except HTTPError as exc:
            if exc.code == refusal:
                return None
            raise SystemExit(f"FAIL {method} {path}: {exc.code} {exc.read().decode(errors='replace')}") from exc

    def create_alliance(self) -> None:
        alliance = self.call("POST", "/alliances", NEW_ALLIANCE, "application/json")
        for link in (alliance["member_url"], alliance["admin_url"]):
            if not link.startswith(f"https://{urlsplit(self.base).hostname}/#"):
                raise SystemExit(f"FAIL the link {link.split('#')[0]} doesn't have the public domain")
        self.token = alliance["member_url"].split("#", 1)[1]
        print(f"created alliance {alliance['id']}")


class AddressHandler(HTTPSHandler):
    """Has urllib use the client's own way to connect."""

    def __init__(self, client: Client) -> None:
        super().__init__()
        self.client = client

    def https_open(self, req: Request) -> http.client.HTTPResponse:
        return self.do_open(self.connection, req)

    def connection(self, host: str, **options: Any) -> http.client.HTTPConnection:
        # Not an HTTPSConnection: what the client connects with is already encrypted.
        connection = http.client.HTTPConnection(host, **options)
        connection.sock = self.client.connect()
        return connection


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
    parser.add_argument(
        "--addresses", nargs="+", default=[], metavar="ADDRESS", type=ipaddress.ip_address,
        help="also connect over these addresses of this host (needs --logs)",
    )  # fmt: skip
    parser.add_argument(
        "--observability", action="store_true", help="also check what the collector sends (needs compose.smoke.yaml)"
    )
    parser.add_argument(
        "--web-hosting", action="store_true",
        help="the stack runs behind Apache (needs --logs and compose.web-hosting.yaml)",
    )  # fmt: skip
    args = parser.parse_args()
    if (args.addresses or args.web_hosting) and not args.logs:
        parser.error("--addresses and --web-hosting need --logs")
    client = Client(args.base_url, args.insecure)
    client.create_alliance()

    observation = upload_and_check(client, SCREENSHOT.name, without_exif(SCREENSHOT.read_bytes()), args.timeout)
    if not observation:
        return 1
    if args.video:
        video = args.video.read_bytes()
        recording = upload_and_check(client, args.video.name, video, args.timeout, in_chunks=args.web_hosting)
        if not recording or not (check_pictures(client, recording) and check_playback(client, recording, video)):
            return 1
    if not (check_web_app(client) and check_health(client)):
        return 1
    addressed = [Client(args.base_url, args.insecure, address) for address in args.addresses]
    if addressed and not (check_own_addresses(addressed) and check_creation_limit(addressed)):
        return 1
    if args.logs and not (
        check_log_limits() and check_worker_logs() and check_caddy_logs(client, addressed, args.web_hosting)
    ):
        return 1
    # The screenshot's observation: check_upload_trace expects the spans of an image.
    if args.observability and not check_observability(client, observation, args.timeout):
        return 1
    # Last, because it looks for the secret in the logs of everything before.
    if args.web_hosting and not check_web_hosting(client):
        return 1
    print("OK")
    return 0


def upload_and_check(
    client: Client, name: str, data: bytes, timeout: float, in_chunks: bool = False
) -> str | None:
    """Upload one file, wait until it's processed, and check its language and that its prices are current.

    Returns the observation's ID, or None if something is wrong.
    """
    if in_chunks:
        upload = send_in_chunks(client, name, data)
    else:
        body, content_type = multipart("files", name, data)
        upload = client.call("POST", "/uploads", body, content_type)
    entry = upload["observations"][0]
    if entry.get("status") != "queued":
        print(f"FAIL upload: {entry}")
        return None
    oid: str = entry["id"]
    print(f"uploaded {name} as observation {oid}")

    deadline = time.monotonic() + timeout
    while True:
        observation = client.call("GET", f"/observations/{oid}")
        if observation["status"] in ("done", "failed") or time.monotonic() > deadline:
            break
        time.sleep(2)
    if observation["status"] != "done":
        print(f"FAIL observation is {observation['status']}: {observation.get('error')}")
        return None
    accepted = [r for r in observation["readings"] if r["status"] != "rejected"]
    print(f"observation done in {observation['processing_ms']} ms: {len(observation['readings'])} readings, "
          f"{len(accepted)} accepted, cities {observation['cities']}, language {observation['language']}")
    if observation["language"] != "en":
        print(f"FAIL the language is {observation['language']!r}, not 'en'")
        return None

    prices = client.call("GET", "/prices")
    ours = [p for p in prices["prices"] if (p.get("price_source") or {}).get("observation_id") == oid]
    if not ours:
        print(f"FAIL no prices from observation {oid}: {prices}")
        return None
    valid_until = datetime.fromisoformat(prices["valid_until"])
    if not datetime.now(UTC) < valid_until <= datetime.now(UTC) + timedelta(days=1):
        print(f"FAIL valid_until {prices['valid_until']} isn't the next reset")
        return None
    for p in ours:
        print(f"  {p['city']:<12} {p['item']:<12} {p['price']:>6} {p['price_pct']:>4}%  stock {p['current_stock']}")
    print(f"{len(ours)} prices, valid until {prices['valid_until']}")
    return oid


def send_in_chunks(client: Client, name: str, data: bytes) -> Any:
    """What the server answers to the completed upload."""
    start = json.dumps({"file": name, "size": len(data)}).encode()
    upload = client.call("POST", "/uploads/chunked", start, "application/json")
    if upload["chunks"] < 2:
        raise SystemExit(f"FAIL {name} fits into one chunk of {upload['chunk_size']} bytes: lower UPLOAD_CHUNK_BYTES")
    for number in range(1, upload["chunks"] + 1):
        chunk = data[(number - 1) * upload["chunk_size"] : number * upload["chunk_size"]]
        client.call("PUT", f"/uploads/chunked/{upload['id']}/chunks/{number}", chunk, "application/octet-stream")
    print(f"sent {name} in {upload['chunks']} chunks")
    return client.call("POST", f"/uploads/chunked/{upload['id']}/complete")


def check_pictures(client: Client, observation: str) -> bool:
    """The picture of a frame that shows a reading loads, and the recording's ``preview_url``."""
    recording = client.call("GET", f"/observations/{observation}")
    frames = [place["frame_ms"] for r in recording["readings"] for place in r["locations"]]
    if not frames or None in frames:
        print(f"FAIL the recording's readings are from the frames {frames}")
        return False
    if not recording["preview_url"]:
        print("FAIL the recording has no preview_url")
        return False
    return check_picture(
        client, f"the picture at {frames[0]} ms", f"{client.base}/observations/{observation}/frames/{frames[0]}"
    ) and check_picture(client, "the preview_url", urljoin(client.base, recording["preview_url"]))


def check_picture(client: Client, name: str, url: str) -> bool:
    """The address loads a JPEG, as in an ``<img>``."""
    try:
        with client.open(Request(f"{url}?token={client.token}")) as response:
            kind, picture = response.headers.get_content_type(), response.read()
    except HTTPError as exc:
        print(f"FAIL {name}: {exc.code} {exc.read().decode(errors='replace')}")
        return False
    if kind != "image/jpeg" or not picture.startswith(b"\xff\xd8\xff"):
        print(f"FAIL {name} is {kind} and starts with {picture[:3]!r}")
        return False
    print(f"{name} loads, {len(picture)} bytes")
    return True


def check_playback(client: Client, observation: str, video: bytes) -> bool:
    """The video can be played from the middle, as a browser asks for it."""
    middle = len(video) // 2
    url = f"{client.base}/observations/{observation}/media?token={client.token}"
    with client.open(Request(url, headers={"Range": f"bytes={middle}-"})) as response:
        status, content = response.status, response.read()
    if (status, content) != (206, video[middle:]):
        print(f"FAIL the video from byte {middle}: {status} with {len(content)} bytes")
        return False
    print(f"the video plays from the middle, byte {middle} of {len(video)}")
    return True


def check_web_app(client: Client) -> bool:
    """The page and its script load."""
    with client.open(Request(client.url("/"))) as response:
        page = response.read().decode()
    script = re.search(r'<script [^>]*src="(/assets/[^"]+\.js)"', page)
    if not script:
        print(f"FAIL the web app's page has no script: {page}")
        return False
    with client.open(Request(client.url(script[1]))) as response:
        kind, code = response.headers.get_content_type(), response.read()
    if kind != "text/javascript" or not code:
        print(f"FAIL the web app's script {script[1]} is {kind} with {len(code)} bytes")
        return False
    print("the web app loads")
    return True


def check_health(client: Client) -> bool:
    """The health check, outside the API and without a token, says that everything is up."""
    try:
        with client.open(Request(client.url("/healthz"))) as response:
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


def check_own_addresses(clients: list[Client]) -> bool:
    """The app can be reached over each address, and Caddy sees the client's own address."""
    if not any(client.address and client.address.version == 4 for client in clients):
        print("FAIL --addresses needs an IPv4 address")
        return False
    for client in clients:
        # A page of its own, to find the request in the log. The server answers with the web app.
        page = f"/{uuid.uuid4().hex}"
        try:
            with client.open(Request(client.url(page), headers=FAKED_HEADERS)):
                pass
        except OSError as exc:
            print(f"FAIL can't reach the app over {client.address}: {exc}")
            return False
        seen = {line["client_ip"] for line in logged_requests(page)}
        if seen != {str(client.address)}:
            print(f"FAIL the client {client.address} has the address {sorted(seen)} in Caddy's full log")
            return False
    print(f"the app can be reached over {', '.join(str(c.address) for c in clients)}, with the client's own address")
    return True


def logged_requests(page: str) -> list[dict[str, Any]]:
    """The lines of Caddy's full log about ``page``, a unique part of an address."""
    # Caddy may write the line only after the client has the answer.
    for _ in range(10):
        lines = [json.loads(line) for line in caddy_full_log().splitlines() if page in line]
        if lines:
            return lines
        time.sleep(0.5)
    return []


def check_creation_limit(clients: list[Client]) -> bool:
    """IPv6 clients of one /64 network share the limit on new alliances. Those of another have their own.

    Nobody gets around it with a faked address.
    """
    networks: dict[ipaddress.IPv6Network, list[Client]] = {}
    for client in clients:
        if isinstance(client.address, ipaddress.IPv6Address):
            networks.setdefault(ipaddress.IPv6Network((client.address, 64), strict=False), []).append(client)
    shared = next((network for network in networks if len(networks[network]) > 1), None)
    other = next((network for network in networks if network != shared), None)
    if not shared or not other:
        print("FAIL --addresses needs two IPv6 addresses of one /64 network and one of another")
        return False
    first, second = networks[shared][:2]
    # The limit is a setting, so this doesn't expect a number.
    if all(may_create_alliance(first) for _ in range(50)):
        print(f"FAIL {first.address} could create 50 alliances")
        return False
    if may_create_alliance(first, FAKED_HEADERS):
        print(f"FAIL {first.address} isn't limited when it sends {FAKED_HEADERS}")
        return False
    if may_create_alliance(second):
        print(f"FAIL {second.address} isn't limited, although {first.address} of its network is")
        return False
    if not may_create_alliance(networks[other][0]):
        print(f"FAIL {networks[other][0].address} is limited, although only {shared} used up its limit")
        return False
    print(f"the limit on new alliances counts {shared} and {other} separately")
    return True


def may_create_alliance(client: Client, headers: dict[str, str] | None = None) -> bool:
    """Create an alliance. False if the limit refuses it."""
    answer = client.call("POST", "/alliances", NEW_ALLIANCE, "application/json", refusal=429, extra_headers=headers)
    return answer is not None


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


def check_caddy_logs(client: Client, addressed: list[Client], web_hosting: bool) -> bool:
    """Caddy's output has no personal data. Its full log has it. Neither has the token.

    ``addressed`` are the clients with an address of their own.
    """
    # The other ways a token gets into a request: a media URL, the page such a URL was opened
    # from, and the redirect from HTTP. The redirect is requested inside the container, so that
    # it works on any published port. Whether wget can follow it doesn't matter.
    page = f"{client.base}/prices?token={client.token}"
    with client.open(Request(page, headers={"Referer": page})):
        pass
    compose(
        "exec", "-T", "caddy", "sh", "-c", 'wget -q -O /dev/null -U "$1" --header "Host: $2" "$3" 2>/dev/null || true',
        "sh", USER_AGENT, urlsplit(client.base).hostname or "", f"http://127.0.0.1/?token={client.token}",
    )  # fmt: skip

    # A broken-off upload is logged with an error text that names addresses, but only when Caddy
    # notices it in one of two possible ways, which is left to chance. An IPv6 client's address
    # looks different, so its uploads are broken off until its own address was in such a text.
    # Behind a web hosting, the text can only have the web hosting's address.
    over_ipv6 = [
        other for other in addressed if other.address and other.address.version == 6 and not web_hosting
    ][:1]  # fmt: skip
    ours: list[dict[str, Any]] = []
    for _ in range(5):
        for _ in range(20):
            for sender in [client, *over_ipv6]:
                break_off_upload(sender, client.token)
        time.sleep(1)
        full = caddy_full_log()
        ours = [json.loads(line) for line in full.splitlines() if USER_AGENT in line]
        errors = "\n".join(line.get("error", "") for line in ours)
        if ADDRESS.search(errors) and all(contains_address(errors, str(sender.address)) for sender in over_ipv6):
            break
    else:
        print(f"FAIL no error text in Caddy's full log has an address{' of an IPv6 client' if over_ipv6 else ''}")
        return False
    # Without the secret there is no redirect either.
    over_http = 403 if web_hosting else 308
    if not any(line.get("status") == over_http for line in ours):
        print(f"FAIL the request over HTTP, answered with {over_http}, isn't in Caddy's full log")
        return False
    addresses = client_addresses(full)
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
        if entry["request"].keys() & {"remote_ip", "remote_port", "client_ip", "headers"} or entry.keys() & {
            "resp_headers", "client_ip",
        }:  # fmt: skip
            print(f"FAIL Caddy's output has an address, a port or headers: {line}")
            return False
        # Whether an error names the client or only Caddy and the server is left to chance, too.
        if ADDRESS.search(entry.get("error", "")):
            print(f"FAIL Caddy's output has an address in an error text: {line}")
            return False
    for address in addresses:
        if contains_address(output, address):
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


def caddy_full_log() -> str:
    read_all = "cd /var/log/caddy; zcat full-*.gz 2>/dev/null; cat full.log"
    return compose("exec", "-T", "caddy", "sh", "-c", read_all)


def client_addresses(full_log: str) -> set[str]:
    """The addresses this run's requests came from, except those from inside the container."""
    ours = [json.loads(line) for line in full_log.splitlines() if USER_AGENT in line]
    # Caddy's own messages about a request have no client_ip.
    addresses = {address for line in ours for address in (line["request"]["remote_ip"], line.get("client_ip"))}
    return addresses - {None, "127.0.0.1", "::1"}


def contains_address(text: str, address: str) -> bool:
    digit = "[0-9a-f]" if ":" in address else r"\d"
    return re.search(rf"(?<!{digit}){re.escape(address)}(?!{digit})", text) is not None


def break_off_upload(client: Client, token: str) -> None:
    """Send the first part of an upload, then reset the connection."""
    url = urlsplit(client.base)
    with client.connect() as connection:
        connection.sendall(
            f"POST {url.path}/uploads HTTP/1.1\r\nHost: {url.netloc}\r\nUser-Agent: {USER_AGENT}\r\n"
            f"Authorization: Bearer {token}\r\nContent-Length: 1000000\r\n"
            "Content-Type: multipart/form-data; boundary=x\r\n\r\n"
            '--x\r\nContent-Disposition: form-data; name="files"; filename="x.png"\r\n\r\n'.encode()
            + bytes(100_000)
        )
        # Linger for 0 seconds: closing sends a reset instead of a regular end.
        linger = struct.pack("hh" if sys.platform == "win32" else "ii", 1, 0)
        connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, linger)


def check_web_hosting(client: Client) -> bool:
    """Only requests through Apache are answered, they arrive as they were sent, and the secret is in no log."""
    settings = dict(setting.split("=", 1) for setting in container_of("caddy")["Config"]["Env"])
    vps, secret = settings["SITE_DOMAIN"], settings["WEB_HOSTING_SECRET"]
    if not secret:
        print("FAIL WEB_HOSTING_SECRET is empty")
        return False
    return (
        check_direct_requests(vps, secret)
        and check_forwarding(client)
        and check_not_forwarded(client)
        and check_secret_not_logged(secret)
    )


def container_of(service: str) -> dict[str, Any]:
    (container,) = json.loads(docker("inspect", *compose("ps", "--quiet", service).split()))
    return dict(container)


def connect_to(service: str, port: int) -> socket.socket:
    """A connection to a port of the service, on this host."""
    return socket.create_connection(("127.0.0.1", published_port(service, port)), timeout=60)


@functools.cache
def published_port(service: str, port: int) -> int:
    return int(compose("port", service, str(port)).rpartition(":")[2])


def status_of(connection: socket.socket, host: str, path: str, headers: dict[str, str]) -> tuple[int, str]:
    """The status that a GET request over ``connection`` gets, and where it redirects to.

    For requests that urllib can't send: to another host than the address has, or with a ``Connection`` header.
    """
    http_connection = http.client.HTTPConnection(host)
    http_connection.sock = connection
    with connection:
        http_connection.request("GET", path, headers={"User-Agent": USER_AGENT, **headers})
        response = http_connection.getresponse()
        return response.status, response.getheader("Location", "")


def check_direct_requests(vps: str, secret: str) -> bool:
    """Caddy refuses everything without the right secret. With it, it answers, which shows that the rest is right."""
    context = ssl._create_unverified_context()
    address = {CLIENT_HEADER: "198.51.100.7"}
    refused: list[dict[str, str]] = [
        {}, address, FAKED_HEADERS, {SECRET_HEADER: secret[:-1], **address}, {SECRET_HEADER: secret},
    ]  # fmt: skip
    for scheme, host, path, answer in (
        ("https", vps, "/", 200),
        ("https", vps, "/healthz", 200),
        ("https", vps, "/api/v1/prices", 401),  # needs a token
        ("https", vps, CERTIFICATE_CHECK + "x", 200),
        ("https", "other.example", "/", 200),  # an empty page
        ("http", vps, "/", 308),
        ("http", vps, CERTIFICATE_CHECK + "x", 308),
        ("http", "other.example", "/", 308),
    ):
        accepted = {SECRET_HEADER: secret, **address}
        for headers, expected in [*((headers, 403) for headers in refused), (accepted, answer)]:
            connection = connect_to("caddy", 443 if scheme == "https" else 80)
            if scheme == "https":
                connection = context.wrap_socket(connection, server_hostname=vps)
            status, _ = status_of(connection, host, path, headers)
            if status != expected:
                # Without the values, because one is the secret.
                print(f"FAIL {scheme}://{host}{path} directly, with {sorted(headers)}: {status} instead of {expected}")
                return False
    print("Caddy refuses requests that didn't come through the web hosting")
    return True


def check_forwarding(client: Client) -> bool:
    """Apache forwards addresses unchanged, and redirects HTTP to the same address over HTTPS."""
    host = urlsplit(client.base).hostname or ""
    for rest in (
        "/links:rotate",
        "/St.%20George%E2%80%99s%3F%25%23",
        "?city=St.%20George%E2%80%99s&more=%2F%3F%26%2B+%25",
        "/a:b//c%20d?e=f?g:h",
    ):
        page = f"/{uuid.uuid4().hex}"
        status, _ = status_of(client.connect(), host, page + rest, {})
        arrived = {line["request"]["uri"] for line in logged_requests(page)}
        # Caddy writes the query anew for its log, so only its values can be compared.
        if status != 200 or {address_parts(uri) for uri in arrived} != {address_parts(page + rest)}:
            print(f"FAIL {page + rest}: {status}, Caddy got {arrived}")
            return False
        redirect = status_of(connect_to("web-hosting", 80), host, page + rest, {})
        if redirect != (308, f"https://{host}{page}{rest}"):
            print(f"FAIL {page + rest} over HTTP: {redirect}")
            return False
    # A request may also name the whole address, as to a proxy. Apache must not answer it with a file of its own
    # folder, where the secret is.
    for scheme in ("https", "http"):
        page = f"/.htaccess?{uuid.uuid4().hex}"
        status_of(client.connect(), host, f"{scheme}://{host}{page}", {})
        if not logged_requests(page.partition("?")[2]):
            print(f"FAIL a request for {scheme}://{host}/.htaccess over HTTPS isn't forwarded")
            return False
        redirect = status_of(connect_to("web-hosting", 80), host, f"{scheme}://{host}{page}", {})
        if redirect != (308, f"https://{host}{page}"):
            print(f"FAIL a request for {scheme}://{host}/.htaccess over HTTP: {redirect}")
            return False
    print("the web hosting forwards addresses unchanged, and redirects HTTP to HTTPS")
    return True


def address_parts(uri: str) -> tuple[str, tuple[tuple[str, str], ...]]:
    path, _, query = uri.partition("?")
    return path, tuple(sorted(parse_qsl(query, keep_blank_values=True)))


def check_not_forwarded(client: Client) -> bool:
    """Apache answers certificate checks itself, and a client can't have it remove the headers for Caddy."""
    host = urlsplit(client.base).hostname or ""
    # The app would answer with its page, and HTTP would be redirected.
    for connection in (client.connect(), connect_to("web-hosting", 80)):
        status, _ = status_of(connection, host, CERTIFICATE_CHECK + uuid.uuid4().hex, {})
        if status != 404:
            print(f"FAIL a certificate check: {status} instead of the web hosting's 404")
            return False
    for header in (SECRET_HEADER, CLIENT_HEADER):
        status, _ = status_of(client.connect(), host, "/", {"Connection": f"close, {header}"})
        if status != 403:
            print(f"FAIL a request that has {header} removed: {status} instead of 403")
            return False
    print("certificate checks stay on the web hosting, and its headers can't be removed")
    return True


def check_secret_not_logged(secret: str) -> bool:
    # With what the containers write to stderr, where Apache has its error log.
    logs = subprocess.run(
        ["docker", "compose", "logs"], check=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8"
    ).stdout
    for name, text in (("the containers' logs", logs), ("Caddy's full log", caddy_full_log())):
        if CERTIFICATE_CHECK not in text:
            print(f"FAIL {name} don't have this run's requests")
            return False
        if secret in text:
            print(f"FAIL the shared secret is in {name}")
            return False
    print("the shared secret is in no log")
    return True


class LogLine(NamedTuple):
    service: str
    environment: str
    level: str
    text: str
    trace: str


class Span(NamedTuple):
    service: str
    environment: str
    trace: str
    id: str
    parent: str
    name: str
    attributes: dict[str, str]


def check_observability(client: Client, observation: str, timeout: float) -> bool:
    containers = {
        c["Config"]["Labels"]["com.docker.compose.service"]: c
        for c in running_containers()
    }
    missing = {"alloy", "docker-proxy", "otlp-receiver", "prometheus"} - containers.keys()
    if missing:
        print(f"FAIL {sorted(missing)} don't run: is observability on, with compose.smoke.yaml?")
        return False
    if "PGPASSWORD=" in containers["alloy"]["Config"]["Env"]:
        print("FAIL the collector can't read the database's statistics: MONITOR_DB_PASSWORD is empty")
        return False
    if not (
        check_isolation(containers)
        and check_collector_files(containers)
        and check_docker_proxy(containers)
        and check_missing_credentials()
    ):
        return False
    secret = uuid.uuid4().hex
    run_queries_with_values(secret)
    if not (
        check_logs_arrive(client, observation, secret)
        and check_trace_arrives(observation)
        and check_upload_trace(observation)
    ):
        return False
    # Another alliance, because one alliance can't upload the same file twice.
    second = Client(client.origin, client.insecure)
    if not check_receiver_down(second, timeout):
        return False
    if not (check_metrics(containers["alloy"]) and check_query_statistics()):
        return False
    forbidden = {"the token": client.token, "the second token": second.token, "the browser name": USER_AGENT,
                 "the uploaded file's name": SCREENSHOT.name,
                 "a detail of Postgres, a value in a query or a field of Caddy that must stay on the host": secret,
                 "a password's hash": "SCRAM-SHA-256"}  # fmt: skip
    return check_received(containers, forbidden)


def running_containers() -> list[dict[str, Any]]:
    containers: list[dict[str, Any]] = json.loads(docker("inspect", *compose("ps", "--quiet").split()))
    return containers


def observed_environment(alloy: dict[str, Any]) -> str:
    """The name of the environment that the collector was started with."""
    settings: dict[str, str] = dict(setting.split("=", 1) for setting in alloy["Config"]["Env"])
    return settings["OBSERVABILITY_ENVIRONMENT"]


def check_isolation(containers: dict[str, Any]) -> bool:
    """Who has the Docker socket, who reaches whom, and what the collector may do."""
    networks = {service: set(c["NetworkSettings"]["Networks"]) for service, c in containers.items()}
    internal = {n["Name"] for n in json.loads(docker("network", "inspect", *set().union(*networks.values())))
                if n["Internal"]}  # fmt: skip
    alloy = containers["alloy"]["HostConfig"]
    problems = []
    for service in ("worker", "postgres", "docker-proxy"):
        if not networks[service] <= internal:
            problems.append(f"{service} has a route to the internet")
    if {s for s, names in networks.items() if names & networks["docker-proxy"]} != {"alloy", "docker-proxy"}:
        problems.append("not only the collector reaches the Docker proxy")
    if {s for s, c in containers.items() if any("docker.sock" in m["Destination"] for m in c["Mounts"])} != {
        "docker-proxy"
    }:
        problems.append("not only the Docker proxy has the Docker socket")
    for service in ("alloy", "docker-proxy"):
        if containers[service]["HostConfig"]["PortBindings"]:
            problems.append(f"{service} publishes a port")
    if alloy["Privileged"] or alloy["CapAdd"] or not alloy["Memory"]:
        problems.append("the collector is privileged, has extra capabilities or no memory limit")
    for problem in problems:
        print(f"FAIL {problem}")
    if not problems:
        print("the Docker proxy, the workers and Postgres are isolated")
    return not problems


def check_collector_files(containers: dict[str, Any]) -> bool:
    """The collector gets only the files it needs, and neither the environment file nor the uploads."""
    mounts = {m["Destination"]: m["RW"] for m in containers["alloy"]["Mounts"]}
    if mounts != COLLECTOR_MOUNTS:
        print(f"FAIL the collector's mounts (path: writable) are {mounts}")
        return False
    # /proc and /sys are the container's own. The worker shows that the search finds uploads.
    find = (
        'find / \\( -path /proc -o -path /sys \\) -prune -o'
        ' -type f \\( -name .env -o -name "$1" \\) -print 2>/dev/null || true'
    )
    upload = compose("exec", "-T", "worker", "sh", "-c", "find /media -type f | head -n 1").strip().rpartition("/")[2]
    found = {s: compose("exec", "-T", s, "sh", "-c", find, "sh", upload) for s in ("worker", "alloy")}
    if not upload or upload not in found["worker"]:
        print("FAIL no upload found in the worker, so it can't be looked for in the collector")
        return False
    if found["alloy"]:
        print(f"FAIL the collector can read {found['alloy']}")
        return False
    print("the collector has neither the environment file nor the uploads")
    return True


def check_docker_proxy(containers: dict[str, Any]) -> bool:
    """It lists containers and shows their metrics, but doesn't create one, run something in one or export files."""
    caddy = containers["caddy"]["Id"]
    for status, method, path in (
        (200, "GET", "/containers/json"),
        (200, "GET", "/metrics"),
        (403, "POST", "/metrics"),
        (403, "GET", "/container-metrics.txt"),
        (403, "POST", "/containers/create"),
        (403, "POST", f"/containers/{caddy}/exec"),
        (403, "GET", f"/containers/{caddy}/export"),
        (403, "GET", f"/containers/{caddy}/archive?path=/etc"),
        (403, "GET", f"/containers/{caddy}/json/../export"),
    ):
        post = ["--post-data", "{}"] if method == "POST" else []
        # Prints the status line, also when it is an error.
        answer = compose(
            "exec", "-T", "docker-proxy", "sh", "-c", 'wget -S -O /dev/null "$@" 2>&1 || true', "sh",
            *post, f"http://127.0.0.1:2375{path}",
        )  # fmt: skip
        if f"HTTP/1.1 {status} " not in answer:
            print(f"FAIL the Docker proxy doesn't answer {status} to {method} {path}: {answer}")
            return False
    print("the Docker proxy only lets the collector read")
    return True


def check_missing_credentials() -> bool:
    """Without its credentials, the collector stops and names the missing setting."""
    run = subprocess.run(
        ["docker", "compose", "run", "--rm", "--no-deps", "-T", "-e", "GRAFANA_CLOUD_TOKEN=", "alloy"],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", timeout=60,
    )  # fmt: skip
    if run.returncode != 1 or "GRAFANA_CLOUD_TOKEN" not in run.stdout:
        print(f"FAIL the collector without a token: exit code {run.returncode}, {run.stdout}")
        return False
    print("without a token, the collector stops with a message")
    return True


def check_logs_arrive(client: Client, observation: str, secret: str) -> bool:
    """Lines of all four services arrive. ``secret`` is put where the collector must remove it."""
    # Not under /api, so the server answers with the web app and doesn't log it.
    page = f"/{uuid.uuid4().hex}"
    url = client.url(page, f"token={client.token}&x={secret}")
    with client.open(Request(url)):
        pass
    # What Caddy never writes itself: a line that isn't JSON, and a field that isn't known.
    unknown_field = json.dumps({"level": "info", "ts": time.time(), "msg": f"smoke test {page}", "new": secret})
    compose(
        "exec", "-T", "caddy", "sh", "-c", 'printf "%s\\n" "$@" > /proc/1/fd/1', "sh",
        f"not JSON {secret}", unknown_field,
    )  # fmt: skip
    # The detail has a second line, and its first one is longer than Docker's limit for one entry.
    compose(
        "exec", "-T", "postgres", "psql", "-U", "uw", "-d", "uw", "-q", "-c",
        "SET client_min_messages = error;"  # psql doesn't need to show it
        f"DO $$ BEGIN RAISE WARNING 'smoke test {page}'"
        f" USING DETAIL = repeat('{secret} ', 1000) || E'\\n{secret}';"
        f" RAISE WARNING 'after the detail {page}'; END $$",
    )  # fmt: skip
    # The worker logs the text of database errors, which has the details too.
    database_error = json.dumps({
        "time": datetime.now(UTC).isoformat(), "level": "WARN", "msg": f"smoke test {page}",
        "error": f'refused\nDETAIL:  a "{secret}"\nCONTEXT:  \\{secret}', "attempt": 1,
    })  # fmt: skip
    compose(
        "exec", "-T", "worker", "sh", "-c", 'printf "%s\\n" "$1" > /proc/1/fd/2', "sh", database_error
    )
    return wait_for_lines({
        "the page's request in Caddy's log": lambda line: line.service == "caddy" and f'"path":"{page}"' in line.text,
        "Caddy's line with an unknown field": lambda line: line.service == "caddy" and f"test {page}" in line.text,
        "Postgres's warning": lambda line: (line.service, line.level) == ("postgres", "warn") and page in line.text,
        "its next one": lambda line: line.service == "postgres" and f"after the detail {page}" in line.text,
        "a database error in the worker's log": lambda line: is_worker_error(line, f"smoke test {page}"),
        "a request in the server's log": lambda line: line.service == "server" and observation in line.text,
        "the finished job in the worker's log": lambda line: is_finished_job(line, observation),
    })  # fmt: skip


def check_trace_arrives(observation: str, seconds: float = 60) -> bool:
    """A request for the observation is a trace with its database queries, and its log line has the trace's ID."""
    deadline = time.monotonic() + seconds
    while True:
        text = received()
        requests = {line.trace for line in log_lines(text)
                    if line.service == "server" and f'/observations/{observation}"' in line.text
                    and line.trace and line.trace == json.loads(line.text).get("trace_id")}  # fmt: skip
        spans = [span for span in received_spans(text) if span.trace in requests]
        for request in spans:
            queries = [s for s in spans if s.parent == request.id and s.attributes.get("db.query.text")]
            if (request.service, request.parent, request.name) == (
                "server", "", "GET /api/v1/observations/{oid}"
            ) and queries:  # fmt: skip
                print(f"the trace of a request arrived, with {len(queries)} database queries")
                return True
        if time.monotonic() > deadline:
            print(f"FAIL no trace of a request for {observation} with its queries within {seconds:.0f} s. "
                  f"Traces in its log lines: {sorted(requests)}, their spans: {spans}")  # fmt: skip
            return False
        time.sleep(2)


def check_upload_trace(observation: str, seconds: float = 60) -> bool:
    """The upload is one trace: the request, the wait in the queue, and the worker's attempt down to the saved result."""
    expected = {"wait in queue", "job attempt", "read image", "load", "classify", "segment", "ocr", "save result"}
    deadline = time.monotonic() + seconds
    while True:
        text = received()
        spans = received_spans(text)
        attempts = [s for s in spans if s.name == "job attempt" and s.attributes.get("observation_id") == observation]
        # The trace of the last line that the worker wrote about it.
        logged = {line.trace for line in log_lines(text) if is_finished_job(line, observation)}
        trace = [s for s in spans if attempts and s.trace == attempts[0].trace]
        roots = [(s.service, s.name, s.id) for s in trace if not s.parent]
        if (
            len(attempts) == 1
            and attempts[0].attributes.get("outcome") == "done"
            and roots == [("server", "POST /api/v1/uploads", attempts[0].parent)]
            and expected <= {s.name for s in trace if s.service == "worker"}
            and logged == {attempts[0].trace}
        ):
            print(f"the upload is a single trace, with {len(trace)} spans of the server and the worker")
            return True
        if time.monotonic() > deadline:
            print(f"FAIL the upload of {observation} isn't a single trace of the server and the worker within "
                  f"{seconds:.0f} s. Attempts: {attempts}, traces in the log: {logged}, spans: {trace}")  # fmt: skip
            return False
        time.sleep(2)


def run_queries_with_values(secret: str) -> None:
    """Put ``secret`` into a query slow enough for the statistics, and into a statement that sets a password."""
    for sql in (
        f"SELECT pg_sleep(0.5), '{secret}'",
        f"BEGIN; CREATE ROLE uw_smoke_test PASSWORD '{secret}'; ROLLBACK",
    ):
        compose("exec", "-T", "postgres", "psql", "-U", "uw", "-d", "uw", "-q", "-c", sql)


def check_query_statistics(seconds: float = 90) -> bool:
    """The text of a query arrived with placeholders, and statements that can hold passwords aren't recorded."""
    deadline = time.monotonic() + seconds
    while True:
        texts = {s["metric"]["query"] for s in prometheus("query", "pg_stat_statements_query_id")["result"]}
        if "SELECT pg_sleep($1), $2" in texts:
            break
        if time.monotonic() > deadline:
            print(f"FAIL the query with a value didn't arrive with placeholders. These did: {sorted(texts)}")
            return False
        time.sleep(3)
    recorded = compose(
        "exec", "-T", "postgres", "psql", "-U", "uw", "-d", "uw", "-tA", "-c",
        "SELECT query FROM monitoring.pg_stat_statements WHERE query ILIKE '%ROLE uw_%'",
    ).strip()  # fmt: skip
    if recorded:
        print(f"FAIL Postgres recorded statements about roles: {recorded}")
        return False
    print(f"the texts of {len(texts)} queries arrived, with placeholders")
    return True


def check_receiver_down(client: Client, timeout: float) -> bool:
    """An upload is processed while the receiver is stopped. Its log lines arrive later."""
    compose("stop", "otlp-receiver")
    try:
        client.create_alliance()
        observation = upload_and_check(client, SCREENSHOT.name, without_exif(SCREENSHOT.read_bytes()), timeout)
    finally:
        compose("start", "otlp-receiver")
    if not observation:
        return False
    print("an upload was processed while the receiver was stopped")
    return wait_for_lines({"the job of that upload": lambda line: is_finished_job(line, observation)})


def is_worker_error(line: LogLine, message: str) -> bool:
    """The line about it is still whole: only the details are missing."""
    if line.service != "worker" or message not in line.text:
        return False
    entry = json.loads(line.text)
    return (entry["error"], entry["attempt"]) == ("refused (details removed)", 1)


def is_finished_job(line: LogLine, observation: str) -> bool:
    return line.service == "worker" and '"job finished"' in line.text and observation in line.text


def wait_for_lines(wanted: dict[str, Callable[[LogLine], bool]], seconds: float = 90) -> bool:
    """Wait until the receiver has a line for each of ``wanted``."""
    deadline = time.monotonic() + seconds
    while True:
        lines = log_lines(received())
        missing = [name for name, matches in wanted.items() if not any(matches(line) for line in lines)]
        if not missing:
            print(f"arrived at the receiver: {', '.join(wanted)}")
            return True
        if time.monotonic() > deadline:
            print(f"FAIL didn't arrive at the receiver within {seconds:.0f} s: {', '.join(missing)}")
            return False
        time.sleep(2)


def received() -> str:
    """Everything the receiver has recorded, as one JSON document per line."""
    with tempfile.TemporaryDirectory() as folder:
        file = Path(folder) / "received.jsonl"
        copy = subprocess.run(
            ["docker", "compose", "cp", "otlp-receiver:/received.jsonl", str(file)],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8",
        )  # fmt: skip
        if copy.returncode:
            raise SystemExit(f"FAIL can't read what the receiver recorded: {copy.stdout}")
        return file.read_text(encoding="utf-8")


def log_lines(text: str) -> list[LogLine]:
    return [
        LogLine(service, environment, record.get("severityText", ""), record["body"].get("stringValue", ""),
                record.get("traceId", ""))
        for service, environment, record in received_records(text, "resourceLogs", "scopeLogs", "logRecords")
    ]  # fmt: skip


def received_spans(text: str) -> list[Span]:
    return [
        Span(service, environment, span["traceId"], span["spanId"], span.get("parentSpanId", ""), span["name"],
             text_attributes(span))
        for service, environment, span in received_records(text, "resourceSpans", "scopeSpans", "spans")
    ]  # fmt: skip


def received_records(text: str, resources: str, scopes: str, records: str) -> Iterator[tuple[str, str, dict[str, Any]]]:
    """Each record of one kind, with its service and environment. The kind is given by OTLP's names for its lists."""
    # The last line can be incomplete, because the receiver goes on writing.
    for document in text.split("\n")[:-1]:
        for resource in json.loads(document).get(resources, []):
            source = text_attributes(resource["resource"])
            for scope in resource[scopes]:
                for record in scope[records]:
                    yield source.get("service.name", ""), source.get("deployment.environment.name", ""), record


def text_attributes(source: dict[str, Any]) -> dict[str, str]:
    return {a["key"]: a["value"].get("stringValue", "") for a in source.get("attributes", [])}


def check_metrics(alloy: dict[str, Any], seconds: float = 200) -> bool:
    """The metrics of dashboards and alert rules arrived, the dashboards' queries return data, the rules can be
    evaluated, every container has its start time, and every worker sends metrics.

    They are asked of the Prometheus behind the receiver, which names metrics as Grafana Cloud does.
    """
    environment = observed_environment(alloy)
    queries, metrics = dashboard_queries(environment)
    rules = alert_rules()
    if not queries or not rules:
        return False
    # The receiver was restarted before this, which has to show.
    expected = {
        (c["Config"]["Labels"]["com.docker.compose.service"], c["Name"].lstrip("/")): int(
            datetime.fromisoformat(c["State"]["StartedAt"]).timestamp()
        )
        for c in running_containers()
    }
    # The ID of its container tells a worker's metrics from those of the others.
    workers = {c["Config"]["Hostname"] for c in running_containers()
               if c["Config"]["Labels"]["com.docker.compose.service"] == "worker"}  # fmt: skip
    claims = f'job_claims_total{{deployment_environment_name="{environment}"}}'
    start_times = f'container_start_time_seconds{{deployment_environment_name="{environment}"}}'
    deadline = time.monotonic() + seconds
    while True:
        problems = [f"{m} didn't arrive" for m in sorted(metrics - set(prometheus("label/__name__/values")))]
        problems += [f"no data for {where}: {query}" for where, query in queries
                     if not prometheus("query", query)["result"]]  # fmt: skip
        problems += alert_problems(environment)
        started = {(s["metric"].get("service_name"), s["metric"].get("container")): int(float(s["value"][1]))
                   for s in prometheus("query", start_times)["result"]}  # fmt: skip
        if started != expected:
            problems.append(f"the containers' start times are {started} instead of {expected}")
        silent = workers - {s["metric"].get("service_instance_id") for s in prometheus("query", claims)["result"]}
        problems += [f"no metrics from the worker {worker}" for worker in sorted(silent)]
        if not problems:
            break
        if time.monotonic() > deadline:
            for problem in problems:
                print(f"FAIL after {seconds:.0f} s, {problem}")
            return False
        time.sleep(3)
    print(f"{len(queries)} dashboard queries return data, {len(rules)} alert rules can be evaluated, "
          f"{len(expected)} containers have their start time, {len(workers)} workers send metrics")

    # Also counts series that have ended, so it is never less than what Grafana Cloud counts.
    series = prometheus("status/tsdb")["headStats"]["numSeries"]
    if series >= MAX_SERIES:
        print(f"FAIL {series} metric series, the limit is {MAX_SERIES}")
        return False
    print(f"{series} metric series")
    return True


def dashboard_queries(environment: str) -> tuple[list[tuple[str, str]], set[str]]:
    """The dashboards' Prometheus queries, each with where it is from, and the metrics they use.

    Those in METRICS_NOT_IN_CI and the queries with them are left out. Without queries, something is wrong.
    """
    queries: list[tuple[str, str]] = []
    metrics: set[str] = set()
    for file in sorted(DASHBOARDS.glob("*.json")):
        dashboard = json.loads(file.read_text(encoding="utf-8"))
        variables = {v["name"] for v in dashboard["templating"]["list"]}
        if not dashboard.get("uid") or "environment" not in variables:
            print(f"FAIL {file.name} has no fixed ID or no switch for the environment")
            return [], set()
        for panel in dashboard["panels"] + [p for row in dashboard["panels"] for p in row.get("panels", [])]:
            for target in panel.get("targets", []):
                if target["datasource"]["type"] != "prometheus":
                    continue
                where = f"{file.name}, {panel['title']!r}"
                # A name that no query has by itself shows whether the switch is used.
                selectors = metric_selectors(prometheus("parse_query", fill_in(target["expr"], "the-switch")))
                for selector in selectors:
                    if ("deployment_environment_name", "=", "the-switch") not in {
                        (m["name"], m["type"], m["value"]) for m in selector["matchers"]
                    }:
                        print(f"FAIL {where} doesn't use the switch for the environment of {selector['name']}")
                        return [], set()
                names = {selector["name"] for selector in selectors}
                metrics |= names - METRICS_NOT_IN_CI
                if not names & METRICS_NOT_IN_CI:
                    queries.append((where, fill_in(target["expr"], environment)))
    if not queries:
        print(f"FAIL no dashboard queries in {DASHBOARDS}")
    return queries, metrics


def alert_rules() -> list[dict[str, Any]]:
    """The alert rules, as the stand-in's Prometheus has loaded them. Without any, something is wrong."""
    rules = [rule for group in prometheus("rules")["groups"] for rule in group["rules"]]
    ids = [rule["labels"].get(RULE_ID) for rule in rules]
    if not rules or None in ids or len(set(ids)) < len(ids):
        print(f"FAIL there are no alert rules, or their fixed IDs aren't there or not unique: {ids}")
        return []
    for rule in rules:
        if not rule["labels"].get("severity") or not rule["annotations"].get("summary"):
            print(f"FAIL the alert {rule['name']!r} has no severity or doesn't say what to check first")
            return []
    return rules


def alert_problems(environment: str) -> list[str]:
    """What is wrong with the alert rules: one can't be evaluated, or what it asks for didn't arrive.

    A rule's own result says nothing, because it is empty as long as all is well. So each metric is asked for by
    itself, with the rule's conditions. Rules for production are checked with this stack's figures.
    """
    rules = alert_rules()
    problems = [] if rules else ["there are no usable alert rules"]
    for rule in rules:
        if rule["health"] != "ok":
            problems.append(f"the alert {rule['name']!r} is {rule['health']}: {rule.get('lastError')}")
        for selector in metric_selectors(prometheus("parse_query", rule["query"])):
            if selector["name"] in METRICS_NOT_IN_CI:
                continue
            conditions = ",".join(
                f"{m['name']}{m['type']}{json.dumps(m['value'])}"
                for m in selector["matchers"] if m["name"] not in ("__name__", "deployment_environment_name")
            )  # fmt: skip
            query = f'{selector["name"]}{{deployment_environment_name="{environment}",{conditions}}}'
            if not prometheus("query", query)["result"]:
                problems.append(f"no data for the alert {rule['name']!r}: {query}")
    return problems


def fill_in(query: str, environment: str) -> str:
    """The query with values for its variables, as Grafana sends it."""
    for name, value in {**GRAFANA_VARIABLES, "environment": environment}.items():
        query = re.sub(rf"\$(\{{{name}\}}|{name}\b)", value, query)
    return query


def metric_selectors(node: Any) -> list[dict[str, Any]]:
    """The metrics that a parsed query reads, each with its conditions."""
    if isinstance(node, list):
        return [selector for child in node for selector in metric_selectors(child)]
    if not isinstance(node, dict):
        return []
    if node.get("type") in ("vectorSelector", "matrixSelector"):
        return [node]
    return metric_selectors(list(node.values()))


def prometheus(path: str, query: str = "") -> Any:
    """What the API of the stand-in's Prometheus answers."""
    url = f"http://{prometheus_address()}/api/v1/{path}?{urlencode({'query': query})}"
    try:
        with urlopen(url, timeout=60) as response:
            return json.load(response)["data"]
    except HTTPError as exc:
        raise SystemExit(f"FAIL {path} {query}: {exc.code} {exc.read().decode(errors='replace')}") from exc


@functools.cache
def prometheus_address() -> str:
    return compose("port", "prometheus", "9090").strip()


def check_received(containers: dict[str, Any], forbidden: dict[str, str]) -> bool:
    """Every line and span has its labels, and nothing received has personal data."""
    text = received()
    lines = log_lines(text)
    environment = observed_environment(containers["alloy"])
    for line in lines:
        problem = None
        if line.service not in {"server", "worker", "postgres", "caddy"}:
            problem = "is of an unknown service"
        elif line.environment != environment:
            problem = "has the wrong environment"
        elif line.level not in {"debug", "info", "warn", "error", "fatal"}:
            problem = "has no level"
        elif line.service == "postgres" and "DETAIL:" in line.text:
            problem = "has details"
        elif line.service == "caddy":
            entry = json.loads(line.text)
            if not entry.keys() <= CADDY_FIELDS:
                problem = "has fields that aren't allowed"
            elif "?" in entry.get("path", ""):
                problem = "has a query"
            elif entry.get("path") == "/healthz":
                problem = "is about the health check"
        if problem:
            print(f"FAIL a received line {problem}: {line}")
            return False
    spans = received_spans(text)
    for span in spans:
        if span.service not in {"server", "worker"} or span.environment != environment:
            print(f"FAIL a received span has the wrong service or environment: {span}")
            return False
    for name, value in forbidden.items():
        if value in text:
            print(f"FAIL the receiver got {name}")
            return False
    addresses = client_addresses(caddy_full_log())
    if not addresses:
        print("FAIL the client's address isn't in Caddy's full log, so it can't be looked for")
        return False
    for address in addresses:
        if contains_address(text, address):
            print(f"FAIL the receiver got the client's address {address}")
            return False
    print(f"{len(lines)} received lines and {len(spans)} spans have labels and no personal data, "
          f"also not {sorted(addresses)}")  # fmt: skip
    return True


if __name__ == "__main__":
    sys.exit(main())
