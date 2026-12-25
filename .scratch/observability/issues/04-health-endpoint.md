# 04 — Health endpoint

**What to build:** `GET /healthz` tells anyone, without a token, whether the database and the workers are up. It works without Grafana, and the outside check uses it later. See the spec, `.scratch/observability/spec.md`, section "Health endpoint".

**Blocked by:** None — can start immediately. Not at the same time as 09, because both change `claim_job`.

**Status:** done

- [x] The answer is JSON with the state of `database` and `workers`, and is never cached. It is outside the API contract, and the web app doesn't answer in its place.
- [x] **200** when the database can be reached within 2 seconds, also when the workers are `down`.
- [x] **503** when it can't, with the database `down` and the workers `unknown`.
- [x] It shows no counts, names, versions or error texts.
- [x] `claim_job` and `extend_job` record when each worker was last seen, also when no job was waiting. Records older than a day are removed.
- [x] `workers` is `ok` while at least one worker was seen in the last 2 minutes.
- [x] The worker's code and the permissions of its role don't change.
- [x] Tests at the server's main seam, with the test clock where it matters:
  - both `ok` after a claim that found a job, after one that found none, and after an extension
  - workers `down` with none seen, and after 2 minutes without contact
  - 503 without a database
- [x] The Compose smoke test checks that both are `ok` in the running stack.
- [x] The server README describes the endpoint.

## Comments

**Answer:** `{"database":"ok","workers":"ok"}`. Other methods than `GET` and `HEAD` get `405`. The reason of a `503` is only in the server's log, as `health check failed`.

**How it works:** migration `0008_workers_last_seen.sql` adds the table `workers` and the function `worker_seen`, which `claim_job` and `extend_job` call. `extend_job` doesn't get the worker's ID, so it takes the one stored with the job.

**Limits,** also in the server README:

- After the last worker stops, `workers` stays `ok` for up to 2 minutes.
- When an observation is deleted while a worker reads its file, that worker isn't seen again until its next claim. A single worker busy with a long video can then show as `down`.
- The 2 seconds include waiting for a free database connection, so a server whose connections are all in use can answer `503` too.
- A server that can't reach the database when it starts exits. Caddy then answers `502`, without the JSON.

**For ticket 05:** the new table `workers` has to be granted to `uw_debug` or listed as hidden.

**For ticket 09:** the current versions of `claim_job` and `extend_job` are in migration 0008, not in 0004. Both have to keep calling `worker_seen`.
