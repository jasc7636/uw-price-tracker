# 04 — Health endpoint

**What to build:** `GET /healthz` tells anyone, without a token, whether the database and the workers are up. It works without Grafana, and the outside check uses it later. See the spec, `.scratch/observability/spec.md`, section "Health endpoint".

**Blocked by:** None — can start immediately. Not at the same time as 09, because both change `claim_job`.

**Status:** ready-for-agent

- [ ] The answer is JSON with the state of `database` and `workers`, and is never cached. It is outside the API contract, and the web app doesn't answer in its place.
- [ ] **200** when the database can be reached within 2 seconds, also when the workers are `down`.
- [ ] **503** when it can't, with the database `down` and the workers `unknown`.
- [ ] It shows no counts, names, versions or error texts.
- [ ] `claim_job` and `extend_job` record when each worker was last seen, also when no job was waiting. Records older than a day are removed.
- [ ] `workers` is `ok` while at least one worker was seen in the last 2 minutes.
- [ ] The worker's code and the permissions of its role don't change.
- [ ] Tests at the server's main seam, with the test clock where it matters:
  - both `ok` after a claim that found a job, after one that found none, and after an extension
  - workers `down` with none seen, and after 2 minutes without contact
  - 503 without a database
- [ ] The Compose smoke test checks that both are `ok` in the running stack.
- [ ] The server README describes the endpoint.
