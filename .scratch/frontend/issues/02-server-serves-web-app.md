# 02 — The server serves the web app

**What to build:** After `docker compose up`, opening the domain shows the web app, and reloading any app page (e.g. `/uploads`) works. The server image builds the app and serves it on the same origin as the API. See the spec, `.scratch/frontend/spec.md`, section "Server changes (approved)".

**Blocked by:** 01 — Frontend foundation from the prototype

**Status:** ready-for-agent

- [ ] The server image's build gets a Node stage that builds the web app. The server image contains the built files and serves them.
- [ ] `/` returns the app's index. Built assets are served with their content types.
- [ ] Any path outside `/api/` without a matching file returns the app's index, so deep links work.
- [ ] Unknown paths under `/api/v1/` still return `problem+json` 404s. API behaviour is unchanged.
- [ ] Hashed assets may be cached long-term. The index is not cached, so a deploy takes effect on the next load.
- [ ] Seam 1 tests (server in-process, real Postgres) cover the index at `/`, the fallback for a deep link, an asset, and a 404 for an unknown API path.
- [ ] The server README and the repository README describe how the app is built and served.
