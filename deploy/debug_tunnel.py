"""Open an SSH tunnel to Postgres on the production host, for the MCP connection uw-db-prod.

    python deploy/debug_tunnel.py                    # the host in PROD_SSH_HOST in .env
    python deploy/debug_tunnel.py user@uw.example.org

While it runs, 127.0.0.1:55434 on this machine is the production Postgres. Ctrl+C closes it.

Postgres publishes no port on the production host. The tunnel ends at the address its
container has in the Compose stack's internal network, which only the host itself can reach.
The address changes when the container is created again, so it is looked up at every start;
the SSH user must therefore be allowed to run ``docker`` there.

Uses the ``ssh`` command with your own SSH configuration and keys. Standard library only.
"""

import argparse
import ipaddress
import re
import subprocess
import sys
from pathlib import Path

ENV_FILE = Path(__file__).resolve().parents[1] / ".env"

# Also in deploy/mcp/prod.toml.
LOCAL_PORT = 55434

# Prints the address of the Compose stack's Postgres container in the network "db".
FIND_ADDRESS = (
    "docker inspect --format"
    " '{{(index .NetworkSettings.Networks \"uncharted-waters_db\").IPAddress}}'"
    " $(docker ps --quiet"
    " --filter label=com.docker.compose.project=uncharted-waters"
    " --filter label=com.docker.compose.service=postgres)"
)


def host_from_env_file() -> str:
    """PROD_SSH_HOST in .env, or "" when it isn't set."""
    if not ENV_FILE.exists():
        return ""
    # A host name holds no spaces, quotes or "#", so what follows them is no part of it.
    found = re.search(r"^PROD_SSH_HOST=['\"]?([^\s'\"#]+)", ENV_FILE.read_text(encoding="utf-8"), re.MULTILINE)
    return found[1] if found else ""


def postgres_address(host: str) -> str:
    """The address of the Postgres container, as seen from the production host."""
    result = subprocess.run(["ssh", "--", host, FIND_ADDRESS], stdout=subprocess.PIPE, text=True)
    if result.returncode != 0:
        raise SystemExit(f"Finding the Postgres container on {host} failed; is the stack running there?")
    try:
        return str(ipaddress.IPv4Address(result.stdout.strip()))
    except ValueError:
        raise SystemExit(f"{host} gave no address of the Postgres container: {result.stdout.strip()!r}") from None


def main() -> int:
    parser = argparse.ArgumentParser(description="Open an SSH tunnel to the production Postgres.")
    parser.add_argument("host", nargs="?", help="user@host or a name from ~/.ssh/config; default: PROD_SSH_HOST in .env")
    host = parser.parse_args().host or host_from_env_file()
    if not host:
        parser.error("no production host: set PROD_SSH_HOST in .env, or pass the host")

    address = postgres_address(host)
    print(f"Tunnel: 127.0.0.1:{LOCAL_PORT} -> Postgres on {host}. Ctrl+C closes it.", flush=True)
    return subprocess.run([
        "ssh", "-N",
        # Exit when the local port is taken, and when the connection is lost.
        "-o", "ExitOnForwardFailure=yes",
        "-o", "ServerAliveInterval=30",
        "-L", f"127.0.0.1:{LOCAL_PORT}:{address}:5432",
        "--", host,
    ]).returncode


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(0)
