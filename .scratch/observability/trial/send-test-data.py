"""Send one log line, one metric and one span to Grafana Cloud.

Checks the three Grafana settings in the repository's .env (ticket 01). Prints
the settings' names and the HTTP status, never a value. Run from anywhere:

    python .scratch/observability/trial/send-test-data.py
"""

import base64
import json
import re
import secrets
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ENDPOINT = "GRAFANA_CLOUD_OTLP_ENDPOINT"
INSTANCE_ID = "GRAFANA_CLOUD_INSTANCE_ID"
TOKEN = "GRAFANA_CLOUD_TOKEN"
NAMES = (ENDPOINT, INSTANCE_ID, TOKEN)


def read_settings(path: Path) -> dict[str, str]:
    settings = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        name, separator, value = line.partition("=")
        if separator and name.strip() in NAMES:
            settings[name.strip()] = value.strip().strip("'\"")
    return settings


def payloads() -> dict[str, dict[str, object]]:
    now = time.time_ns()
    resource = {
        "attributes": [
            {"key": "service.name", "value": {"stringValue": "uw-trial"}},
        ]
    }
    log = {"timeUnixNano": str(now), "severityText": "INFO", "body": {"stringValue": "uw trial log line"}}
    metric = {"name": "uw_trial", "gauge": {"dataPoints": [{"timeUnixNano": str(now), "asDouble": 1}]}}
    span = {
        "traceId": secrets.token_hex(16),
        "spanId": secrets.token_hex(8),
        "name": "uw trial span",
        "kind": 1,
        "startTimeUnixNano": str(now - 1_000_000),
        "endTimeUnixNano": str(now),
    }
    return {
        "logs": {"resourceLogs": [{"resource": resource, "scopeLogs": [{"logRecords": [log]}]}]},
        "metrics": {"resourceMetrics": [{"resource": resource, "scopeMetrics": [{"metrics": [metric]}]}]},
        "traces": {"resourceSpans": [{"resource": resource, "scopeSpans": [{"spans": [span]}]}]},
    }


def send(url: str, authorization: str, payload: dict[str, object]) -> str | None:
    """Return None if everything was accepted, otherwise what went wrong."""
    request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "Authorization": authorization},
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            answer = json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as error:
        return f"HTTP {error.code}"
    except (OSError, ValueError) as error:
        # Not the message: it can quote the address.
        return type(error).__name__
    # A 200 can still report rejected items.
    rejected = answer.get("partialSuccess") or {}
    return json.dumps(rejected) if rejected else None


def main() -> int:
    env_file = Path(__file__).resolve().parents[3] / ".env"
    settings = read_settings(env_file)
    missing = [name for name in NAMES if not settings.get(name)]
    if missing:
        print(f"Missing in {env_file}: {', '.join(missing)}")
        return 2
    endpoint = settings[ENDPOINT].rstrip("/")
    if not re.fullmatch(r"https?://[\w.:-]+(/[\w-]+)*", endpoint):
        print(f"{ENDPOINT} in {env_file} is not a web address")
        return 2
    credentials = f"{settings[INSTANCE_ID]}:{settings[TOKEN]}"
    authorization = "Basic " + base64.b64encode(credentials.encode()).decode()
    failed = False
    for signal, payload in payloads().items():
        problem = send(f"{endpoint}/v1/{signal}", authorization, payload)
        print(f"{signal}: {problem or 'accepted'}")
        failed = failed or problem is not None
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
