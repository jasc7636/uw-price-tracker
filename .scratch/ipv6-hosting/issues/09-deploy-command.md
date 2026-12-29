# 09 — Update the VPS with one command

**What to build:** The operator updates the VPS from their own computer with one command, and sees at the end whether the app is up. Going back to an earlier version works the same way. Nothing is built on the VPS, and it needs neither GitHub nor a login for Docker Hub. See the spec, section "Images and updates".

**Blocked by:** 08 — CI publishes tested images

**Status:** done

- [x] The script is in Python like the others, needs no extra packages, and runs on Windows and Linux. It uses the existing SSH setting.
- [x] By default it installs the latest commit of `main` on GitHub. Another version can be named. It stops before changing anything when the images of that version don't exist.
- [x] It copies the Compose file and the deployment files of that version, not those of the working folder.
- [x] It never copies or changes a setting or secret in the VPS's `.env`. When there is none, it stops and says what to do.
- [x] It downloads the images, restarts what has changed without building, and waits for the health check at the public domain. If the app isn't up in time, it says so and exits with an error.
- [x] The installed version is kept on the VPS, so that later Compose commands there use the same one.
- [x] Postgres, the uploaded files and Caddy's certificates outlast an update.
- [x] Tried by hand against a Linux host or virtual machine: a first installation, an update, going back, and a version that doesn't exist. The result is written into this ticket.
- [x] The README describes how to set up a new VPS: Docker, the media folder and its owner, `.env`, SSH, the firewall, and the first installation. It says that going back doesn't undo database migrations.

## Comments

The script is `deploy/deploy.py`. It reads `PROD_SSH_HOST` like `debug_tunnel.py`. On the VPS, everything is in `~/uncharted-waters`.

**Decided on the way:**

- **The version is written into the copied `compose.yaml`,** as the default of `UW_VERSION`, because `.env` must not be changed. A `UW_VERSION` in the VPS's `.env` would override it, so the script then stops.
- **The new images are downloaded before any file is replaced.** If that fails, the running app stays as it was.
- **Caddy and the collector are restarted when only their mounted files have changed.** Compose doesn't notice that. The script compares what each container sees with the file on the disk, so it also finds what an update that broke off has left behind.
- **Files come from `git archive` without conversion of line ends.** With `core.autocrlf`, Git for Windows would otherwise send CRLF.
- **It also stops when the media folder is missing or has the wrong owner.** Docker would create it for root, and the server couldn't save uploads.
- **Not noticed:** a new worker that doesn't start, because the health check says `ok` for up to 2 minutes after the last one was seen.

**Tried out on 2026-12-29 and 30:** the VPS was a container with Debian 13, sshd, Docker 29.10.1 and Compose 5.8.0. No version is on Docker Hub yet, so a local registry and a stand-in for Docker Hub's API had the images of `0a3a472` (A) and of a test commit (B), which has another Caddyfile, one more file in `deploy/` and one less. The stand-in for GitHub was a local repository. The script ran on Linux, and for the update to B on Windows, with `core.autocrlf` on.

| Case | Result |
| ---- | ------ |
| First installation of A | The app is up. An upload was processed. |
| Update to B | The server and the workers have the new images. Caddy was restarted and uses the new Caddyfile, Postgres kept running. The files in `deploy/` are exactly those of B, without CRLF and without uncommitted changes of the working folder. |
| Going back to A | The same in the other direction. |
| A again | Nothing was restarted. |
| After each update | `.env`, the upload with its prices and its file, and Caddy's certificate are the same as before. |
| `WORKER_COUNT` changed in `.env`, then `docker compose up -d` on the VPS | It uses the installed version and builds nothing. |
| An update that broke off after the files were replaced, repeated | Caddy was restarted with the new Caddyfile. |
| A commit without images, with only the server's image, from before the images, or an unknown one | It stops before it connects to the VPS. The first and the third also with the real Docker Hub and GitHub. |
| No `.env`, a required setting missing, `UW_VERSION` set, no media folder, the download fails | It stops, says what to do, and has changed nothing. |
| The app doesn't come up (Caddy answered `403`; limit lowered from 5 minutes to 1) | It says so, shows how to see the logs and how to go back, and exits with 1. |

**Still open, for ticket 10:** a run with images from the real Docker Hub, on the real VPS. This needs the first push to `main` (see ticket 08). Updating with observability switched on wasn't tried.
