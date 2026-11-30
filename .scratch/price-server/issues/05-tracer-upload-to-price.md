# 05 — Tracer bullet: screenshot upload to price

**What to build:** A member uploads a screenshot. It's queued, a worker reads it, and its prices show up in `GET /prices`. This is the thinnest complete path through every layer.
- `POST /uploads` accepts images (type checked by magic bytes, per-file size limit):
  - Each file streams to a temporary file in the media folder while its SHA-256 is computed.
  - It's then renamed into place, and the observation and its job are committed together. The server notifies waiting workers.
  - Media paths are built only from the alliance id, observation id and extension.
- The queue lives in Postgres:
  - a jobs table, plus `claim_job`, `complete_job` and `fail_job`, created by the server's migrations;
  - `complete_job` validates the result document against the shared schema, inserts the readings, sets the observation to `done` and deletes the job, all in one transaction;
  - the worker connects with a database role that may only execute these three functions.
- The worker loop:
  - waits for notifications and also polls as a fallback;
  - claims a job, runs the observation processor from ticket 02 on the media file, and calls `complete_job`, or `fail_job` on error.
- Compose adds the `worker` service:
  - `WORKER_COUNT` sets its replicas and is passed to the server;
  - the media folder is mounted read-write in the server and read-only in the workers.
- `GET /observations/{oid}` returns the observation with its readings.
- `GET /prices` returns one price per (city, good), calculated at read time:
  - the confidence-weighted OCR majority over the current cycle's readings, from `PRICE_RESET_TIMES_UTC`;
  - `valid_until` is the next reset.

See the spec (stories 13, 26, 51, 55, 61, 69, 72, 78–81; Implementation Decisions → Upload rules, Queue, Price calculation, Database schema; Testing Decisions → Seams 1 and 3, thin checks).

**Blocked by:** 02 — Worker turns one image into a result document; 04 — Server skeleton, deployment, alliances and access

**Status:** ready-for-agent

- [ ] Uploading a tracked screenshot with a member token returns 202 with a queued observation. The file lies in the media folder under an id-based path.
- [ ] The observation and its job are created in one transaction. An interrupted upload never leaves a row without its file.
- [ ] A worker picks the job up within seconds and the observation becomes `done` with readings.
- [ ] The worker's database role can execute only the three queue functions.
- [ ] `complete_job` rejects a result document that doesn't match the schema.
- [ ] `GET /prices` shows the screenshot's prices with `valid_until` set to the next reset.
- [ ] Seam 1 tests drive uploads over HTTP and complete jobs by calling the queue functions with prepared result documents. The prepared documents validate against the shared schema.
- [ ] One worker-loop integration test against real Postgres: insert a job, run one iteration, see `done` with readings.
- [ ] One end-to-end smoke test on the Compose stack: upload, poll until `done`, prices present.
