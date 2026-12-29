"""Install a version of the app on the VPS, and wait until it is up.

    python deploy/deploy.py            # the latest commit of main on GitHub
    python deploy/deploy.py <commit>   # another version, also an earlier one

It runs on your computer and connects with ``ssh`` to the host in PROD_SSH_HOST in ``.env``. That
user must be allowed to run ``docker`` there. The README describes how to set up a new VPS.

A version can be installed when CI has uploaded its images to Docker Hub. Its ``compose.yaml`` and
``deploy/`` come from Git, not from the working folder, and replace those in ``~/uncharted-waters``
on the VPS. The version is written into that ``compose.yaml``, so that later Compose commands there
use it too. The ``.env`` on the VPS is only read, by Compose. Everything that can be checked or
downloaded beforehand is, so that an error there leaves the running app as it was.

At the end it asks the health check at the public domain, from this computer. ``workers`` stays
``ok`` there for up to 2 minutes after the last worker has stopped, so a new worker that doesn't
start isn't noticed.

Exits 0 when the app is up, otherwise 1 (2 for wrong arguments or without PROD_SSH_HOST). Needs Git. Standard library only.
"""

import argparse
import http.client
import io
import json
import re
import subprocess
import sys
import tarfile
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from debug_tunnel import host_from_env_file

REPOSITORY = Path(__file__).resolve().parents[1]

# On the VPS, in the home folder of the SSH user.
FOLDER = "uncharted-waters"

# How compose.yaml names the app's own images.
IMAGE = re.compile(r"^ *image: (\S+):\$\{UW_VERSION:-local\}$", re.MULTILINE)

HEALTHY = {"database": "ok", "workers": "ok"}

# Enough for the first certificate, and for the workers to load their models on a slow host.
SECONDS_TO_GET_UP = 300

# The exit status of RECEIVE when the VPS has no .env. ssh itself uses 255, and Compose 1.
NO_ENV_FILE = 3

# Gets the files as a tar archive, with INSTALL among them, and the names of the app's images as arguments.
RECEIVE = (
    f"test -f {FOLDER}/.env || exit {NO_ENV_FILE}; "
    f"umask 022 && cd {FOLDER} && rm -rf .incoming && mkdir .incoming && tar -xf - -C .incoming"
    " && sh .incoming/install.sh"
)

# Not a file in deploy/, because an earlier version's deploy/ may not have it.
# Prints the version that was installed before, if any, and in the last line the public domain. Everything
# else goes to stderr.
INSTALL = r"""
set -eu
exec 3>&1 1>&2

stop() {
  echo "$*"
  echo "Nothing was changed."
  rm -rf .incoming
  exit 1
}

if [ "$(stat -c %u media 2> /dev/null)" != 65532 ]; then
  stop "The folder for uploaded files is missing or has the wrong owner. In $PWD, run:
  mkdir -p media && sudo chown 65532:65532 media"
fi

new="docker compose --project-directory . --file .incoming/compose.yaml"
images=$($new config --images) || stop "Compose can't use the settings in $PWD/.env."
for image; do
  echo "$images" | grep -qxF "$image" ||
    stop "UW_VERSION is set on the VPS, probably in $PWD/.env. Remove it: this script sets the version."
done
$new pull || stop "Downloading the images failed."
# Compose may only warn about an image that it could also build.
docker image inspect $images > /dev/null || stop "Downloading the images failed."

sed -n 's/.*:${UW_VERSION:-\([0-9a-f]\{40\}\)}.*/\1/p' compose.yaml 2> /dev/null | sort -u >&3
$new config --environment | sed -n 's/^DOMAIN=//p' >&3

rm -rf deploy
mv .incoming/deploy .incoming/compose.yaml .
rm -rf .incoming
docker compose up --detach --no-build --remove-orphans

# Compose doesn't notice when only the content of a mounted file has changed, and the container still sees
# the old file. Comparing what it sees also finds what an update that broke off has left behind.
folder=$(pwd -P)/deploy
outdated=$(
  for container in $(docker ps --all --quiet --filter label=com.docker.compose.project=uncharted-waters \
    --filter label=com.docker.compose.oneoff=False); do
    docker inspect --format '{{range .Mounts}}{{println .Source .Destination}}{{end}}' "$container" |
      while read -r source target; do
        case $source in "$folder"/*)
          docker exec "$container" cat "$target" < /dev/null 2> /dev/null | cmp -s - "$source" || echo "$container"
        esac
      done
  done | sort -u
)
if [ -n "$outdated" ]; then
  echo "Restarting the containers whose files in deploy/ have changed"
  docker restart $outdated
fi
"""


def git(*arguments: str, problem: str = "") -> bytes:
    """What Git prints. When it fails, ``problem`` says what that means."""
    result = subprocess.run(["git", "-C", str(REPOSITORY), *arguments], stdout=subprocess.PIPE)
    if result.returncode != 0:
        raise SystemExit(f"{problem or f'git {arguments[0]} failed'}. Nothing was changed.")
    return result.stdout


def find_commit(version: str) -> str:
    """The full hash of the wanted version. ``main`` is the one on GitHub, not the local branch."""
    git("fetch", "--quiet", "origin", "main")
    commit = f"{'FETCH_HEAD' if version == 'main' else version}^{{commit}}"
    problem = f"{version} isn't a commit that this repository knows"
    return git("rev-parse", "--verify", "--quiet", "--end-of-options", commit, problem=problem).decode().strip()


def is_on_docker_hub(image: str, tag: str) -> bool:
    account, name = image.split("/")
    url = f"https://hub.docker.com/v2/namespaces/{account}/repositories/{name}/tags/{tag}"
    try:
        with urlopen(Request(url, method="HEAD"), timeout=30):
            return True
    except HTTPError as exc:
        if exc.code == 404:
            return False
        raise SystemExit(f"Docker Hub answered {exc.code} for {image}. Nothing was changed.") from exc
    except OSError as exc:
        raise SystemExit(f"Docker Hub can't be reached: {exc}. Nothing was changed.") from exc


def pack(commit: str, compose: str) -> bytes:
    """A tar archive with everything that the VPS gets."""
    # Without the two settings, Git for Windows may write CRLF.
    files = io.BytesIO(git("-c", "core.autocrlf=false", "-c", "core.eol=lf", "archive", commit, "deploy"))
    with tarfile.open(fileobj=files, mode="a") as archive:
        for name, text in (("compose.yaml", compose), ("install.sh", INSTALL)):
            content = text.encode()
            entry = tarfile.TarInfo(name)
            entry.size = len(content)
            archive.addfile(entry, io.BytesIO(content))
    return files.getvalue()


def health_problem(domain: str) -> str:
    """What is wrong with the app, or "" when it is up."""
    try:
        with urlopen(f"https://{domain}/healthz", timeout=15) as response:
            answer = response.read(1000)
    except HTTPError as exc:
        return f"{exc.code} {exc.read(200).decode(errors='replace')}".rstrip()
    # ValueError: DOMAIN isn't a possible host name.
    except (OSError, ValueError, http.client.HTTPException) as exc:
        return f"no answer ({exc})"
    try:
        return "" if json.loads(answer) == HEALTHY else answer.decode()[:200]
    except ValueError:
        return "a page that isn't the health check"


def wait_until_up(domain: str) -> str:
    """The last problem, or "" when the app is up."""
    deadline = time.monotonic() + SECONDS_TO_GET_UP
    while (problem := health_problem(domain)) and time.monotonic() < deadline:
        time.sleep(3)
    return problem


def main() -> int:
    parser = argparse.ArgumentParser(description="Install a version of the app on the VPS, and wait until it is up.")
    parser.add_argument("version", nargs="?", default="main", help="a commit; default: the latest one of main on GitHub")
    version = parser.parse_args().version
    host = host_from_env_file()
    if not host:
        parser.error("no VPS: set PROD_SSH_HOST in .env")

    commit = find_commit(version)
    print(git("log", "-1", "--format=Version %H%n  %s (%cs)", commit).decode(errors="replace").rstrip(), flush=True)
    compose = git("show", f"{commit}:compose.yaml").decode()
    images = IMAGE.findall(compose)
    if not images:
        raise SystemExit("This version is from before CI uploaded images. Nothing was changed.")
    missing = [image for image in images if not is_on_docker_hub(image, commit)]
    if missing:
        raise SystemExit(
            f"Not on Docker Hub in this version: {', '.join(missing)}. Nothing was changed.\n"
            "CI uploads the images of the last commit of each push to main, once all tests have passed."
        )

    files = pack(commit, compose.replace("${UW_VERSION:-local}", f"${{UW_VERSION:-{commit}}}"))
    names = " ".join(f"{image}:{commit}" for image in images)
    print(f"Installing it on {host}", flush=True)
    result = subprocess.run(["ssh", "--", host, f"{RECEIVE} {names}"], input=files, stdout=subprocess.PIPE)
    if result.returncode == NO_ENV_FILE:
        raise SystemExit(
            f"{host} has no settings, the file ~/{FOLDER}/.env. Nothing was changed.\n"
            'Create it from .env.example. The README says how, under "Setting up a VPS".'
        )
    *previous, domain = result.stdout.decode().split() or [""]
    way_back = "".join(f"\nTo go back: python deploy/deploy.py {old}" for old in previous if old != commit)
    if result.returncode != 0:
        raise SystemExit(f"The installation failed, see above.{way_back}")

    print(f"Installed. Waiting for https://{domain}/healthz", flush=True)
    if problem := wait_until_up(domain):
        raise SystemExit(
            f"The app isn't up after {SECONDS_TO_GET_UP // 60} minutes. The last answer: {problem}\n"
            f'To see why: ssh {host} "cd {FOLDER} && docker compose ps --all && docker compose logs --tail 50"{way_back}'
        )
    print("The app is up.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit("Stopped. If the installation had begun, run the command again to finish it.")
