# 02 — The server serves the web app

**What to build:** After `docker compose up`, opening the domain shows the web app, and reloading any app page (e.g. `/uploads`) works. The server image builds the app and serves it on the same origin as the API. See the spec, `.scratch/frontend/spec.md`, section "Server changes (approved)".

**Blocked by:** 01 — Frontend foundation from the prototype

**Status:** done

- [x] The server image's build gets a Node stage that builds the web app. The server image contains the built files and serves them.
- [x] `/` returns the app's index. Built assets are served with their content types.
- [x] Any path outside `/api/` without a matching file returns the app's index, so deep links work.
- [x] Unknown paths under `/api/v1/` still return `problem+json` 404s. API behaviour is unchanged.
- [x] Hashed assets may be cached long-term. The index is not cached, so a deploy takes effect on the next load.
- [x] Seam 1 tests (server in-process, real Postgres) cover the index at `/`, the fallback for a deep link, an asset, and a 404 for an unknown API path.
- [x] The server README and the repository README describe how the app is built and served.

## Comments

Done in the commit "feat: the server serves the web app", review fixes included, on `feature/frontend`.

- The server image has a Node 22 stage that runs `npm ci` and `npm run build`, as CI does. It copies `dist` to `/web`, and the image sets `WEB_DIR=/web`. `internal/webapp` reads the files into memory at startup.
- A `WEB_DIR` without `index.html` stops the server. Without `WEB_DIR` (plain `go run`) the server serves only the API.
- Files under `assets/` get `Cache-Control: public, max-age=31536000, immutable`. Everything else, the index included, gets `no-cache` with a strong `ETag`.
- **Deviation from the spec:** a missing file under `/assets/` is a plain `404`, not the index (decided after review). A tab still running an old build after a deploy then gets a clear error, not HTML in place of a script. The spec line "Any path outside `/api/` without a matching file returns the app's `index.html`" has this exception now.
- Only `GET` and `HEAD`; other methods outside `/api/` get `405`. The server's access log covers only the API; Caddy logs every request.
