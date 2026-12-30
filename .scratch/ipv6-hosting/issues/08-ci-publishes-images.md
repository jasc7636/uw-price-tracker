# 08 — CI publishes tested images

**What to build:** Every commit on `main` that passes all tests can be installed without building it. Its two images, the server with the web app and the worker, are public on Docker Hub. See the spec, section "Images and updates".

**Blocked by:** None — can start immediately. The operator has created the two public repositories on Docker Hub, `uw-server` and `uw-worker`. GitHub has the account name as the Actions variable `DOCKERHUB_USERNAME`, and an access token (read and write) as the Actions secret `DOCKERHUB_TOKEN`. The token has not been tried yet.

**Status:** done

- [x] The images are uploaded only for `main`, and only after all other jobs have passed. They are the same ones that the smoke test ran, not built again.
- [x] Their tag is the commit.
- [x] Pull requests, also from forks, pass without the token and never get it.
- [x] CI fails if an image has a `.env` file in it.
- [x] Compose names both images, with the tag as a setting. Building and starting locally with one command works as before, without a Docker Hub account.
- [x] Both images can be downloaded without logging in.
- [x] The README says how the images are made, and which secrets GitHub needs.

## Comments

The images are `jakobschmid/uw-server` and `jakobschmid/uw-worker`, and the setting for their tag is `UW_VERSION` (default `local`). In CI, the new job `images` builds both and saves them as an artifact. The worker's smoke tests and all three runs of the Compose smoke test load that, and `publish` uploads it.

**Still open:** CI has not run with this change, because nothing has been pushed yet. The first push to `main` shows whether the token works. Then download both images without a login, tick the last box and set the status to `done`.

**Decided on the way:**

- **The check for `.env` files looks into every layer,** also at files that a later layer deletes (`deploy/check_images.py`). Git has no `.env`, so CI first puts an empty one into every folder. Without that, the check would always pass.
- **It found a gap:** `worker/Dockerfile.dockerignore` let `.env` files in the worker's folders into the image. Both ignore files now leave them out everywhere.
- **It only finds files.** Values that a build would compile into the web app from a `.env` aren't noticed. The ignore file keeps those out.

**Tried out on 2026-12-29:**

- With the old ignore files, the check fails and names ten files in the worker's image. With the new ones it passes. It also finds a deleted file, in layers compressed with zstd, and in archives of both of Docker's image stores (28.5.2 and 29.9.2).
- The smoke test (without its variants) on a stack started with `--no-build` from the built images, and the worker's smoke tests without a network.
- On a fresh Docker 28.5.2: load the archive, upload to a registry, download again. The images were the same.
- `docker compose up` without `--build` and without an image: Compose doesn't find `local` on Docker Hub and builds it.

**For ticket 09:**

- CI runs once per push, so only the last commit of a push gets images.
- The two uploads are separate. One can fail alone, so check for both images.
- A `UW_VERSION` in the VPS's `.env` would override a default in the copied Compose file.
- The images are only for amd64, the architecture of GitHub's runner.

**Done on 2026-12-30:** all jobs passed for `640c7be`, and `publish` uploaded both images. The VPS downloaded them without a login to Docker Hub.
