# Server

Go API server, implementing [`../api/openapi.yaml`](../api/openapi.yaml) under `/api/v1`.

Responsibilities:

- HTTP API under `/api/v1`, the health check at `/healthz`, and the built web app from `../frontend` under `/`.
- Capability tokens (member, admin, edit), rate limits, upload and queue limits.
- Upload checks from file headers only (size, type, image dimensions, video duration and resolution), `captured_at` from EXIF / video metadata, media files in the host folder.
- Owns the Postgres schema and its migrations, including the queue functions the worker calls (`claim_job`, `extend_job`, `complete_job`, `fail_job`).
- Price consensus, coverage and routes, computed when they are read.

Built: the web app at `/` (see "Web app"), alliances (`POST /alliances` rate-limited per IP, `GET /alliances`, `DELETE /alliances`, `POST /alliances/links:rotate`), token authentication, uploads of images and videos (`POST /uploads`, and in chunks with `POST /uploads/chunked`) with all upload rules, the queue caps and the limits on unfinished uploads, the media cleanup, the fair job queue the workers take them from, `GET /observations` (JSON and CSV), `GET /observations/{oid}`, `GET /observations/{oid}/media`, `GET /observations/{oid}/frames/{frame_ms}`, `PATCH` and `DELETE /observations/{oid}` with edit tokens, `GET /prices` (JSON and CSV) with the full consensus, `GET /coverage` (JSON and CSV), and `GET /routes`. `GET /alliances` carries the current cycle's stats. That is every operation of the contract.

## Layout

| Package             | What it does |
| ------------------- | ------------ |
| `cmd/server`        | The binary: reads the configuration, starts the app, shuts down on SIGTERM. Also the subcommands `migrate` and `new-admin-link`. |
| `internal/app`      | Assembles the server: database pool, migrations, HTTP handler (the API under `/api/`, the health check at `/healthz`, the web app elsewhere), the periodic media cleanup. Its tests are the Seam 1 tests. |
| `internal/api`      | Types, router and strict server interface generated from the contract. Don't edit `api.gen.go`; change the contract and run `go generate ./...`. CI checks that it was run, and so does the pre-commit hook; see "Commands" in the [frontend README](../frontend/README.md) for switching it on. |
| `internal/httpapi`  | Implements the strict server interface, plus authentication, problem+json errors, the access log, and the trace and metrics of each request. |
| `internal/access`   | Creates, stores and looks up capability tokens. |
| `internal/observations` | Stores observations with their jobs, and the unfinished uploads that are sent in chunks; lists and reads them back with reading statuses calculated against the current prices. Also measures the queue and the stored files. |
| `internal/media`    | The media folder: temporary files, chunks, id-based paths, opening files, removing leftovers. |
| `internal/mediainfo` | Reads type, size in pixels, video duration and capture time from file headers, without decoding. |
| `internal/prices`   | Price cycles from the reset schedule, and the consensus of a cycle's readings. |
| `internal/coverage` | Which cities and goods have no price yet, from the prices. |
| `internal/routes`   | The most profitable trade routes, from the prices and the goods' weights. |
| `internal/health`   | Answers `GET /healthz`: whether the database and the workers are up. |
| `internal/telemetry` | Traces and metrics: sending them to the collector, the spans of database queries, the trace ID in log lines, and the metrics of the connection pool and the Go runtime. |
| `internal/webapp`   | Serves the built web app: its files, and its `index.html` for every other path outside `/api/` except `/healthz` and under `/assets/`. |
| `internal/rules`    | Loads the shared rules file and checks readings against it (the checks `PATCH` runs). |
| `internal/db`       | Migrations (embedded SQL files in `internal/db/migrations`), the queue functions, and the database roles for the workers, for debugging and for monitoring, set up at startup in one transaction. |
| `internal/dbtest`   | Throwaway Postgres databases for tests. |

## Web app

The image builds the web app from [`../frontend`](../frontend) in a Node stage (`npm run build`, as in CI) and copies its `dist` folder to `/web`; `WEB_DIR=/web` makes the server serve it (`internal/webapp`). The files are read into memory at startup, so a deploy is a new image. A `WEB_DIR` without `index.html` stops the server; without `WEB_DIR` (`go run` on its own) it serves the API only.

- Paths under `/api/` are the API's. One that matches no operation is a `problem+json` `404`, never the app.
- `/healthz` is the health check's (see "Health").
- Any other path is the file of that name in the build, or else the app's `index.html`, so the app's own routes (`/uploads`, `/market`, …) load and reload. Only `GET` and `HEAD`; other methods get `405`.
- A missing file under `assets/` is a plain `404` (`no-cache`), not the index: it belongs to another build, and a tab still running an old build after a deploy then gets a clear error instead of HTML in place of a script.
- Content types come from the file extension, from a fixed table for the files Vite writes (`.js`, `.css`, `.svg`, `.woff2`, …), not from the host's MIME database. Every file gets `X-Content-Type-Options: nosniff` and a strong `ETag` (its SHA-256).
- **Caching:** files under `assets/` have a hash of their content in their name, so they get `Cache-Control: public, max-age=31536000, immutable`. Everything else, `index.html` included, gets `no-cache`: browsers check it with its `ETag` (`304` when unchanged) before each use, so a deploy takes effect on the next load.
- The access log covers the API only, not the web app or the health check; Caddy's access log has every request (see "Logs" in the [main README](../README.md)).

## Health

`GET /healthz` tells anyone, without a token, whether the database and the workers are up. It is outside the API and its contract, and is never cached (`Cache-Control: no-store`).

| Answer | When |
| --- | --- |
| `200` `{"database":"ok","workers":"ok"}` | The database answered within 2 seconds, and at least one worker was seen in the last 2 minutes. |
| `200` `{"database":"ok","workers":"down"}` | No worker was seen in the last 2 minutes. Prices, routes and uploads still work, but uploads wait in the queue. |
| `503` `{"database":"down","workers":"unknown"}` | The server got no answer from the database within 2 seconds. |

- It says nothing else, because it is public. Why the database didn't answer is in the server's log, as `health check failed`.
- `claim_job` and `extend_job` record in the `workers` table when each worker was last seen, also when no job was waiting. An idle worker claims every 10 to 30 seconds, and a working one extends its lease every 40 seconds. Workers not seen for a day are removed.
- `workers` can lag behind: it stays `ok` for up to 2 minutes after the last worker stopped, and after a longer stop it is `down` until a worker has loaded its engines and claims.
- A worker whose observation is deleted while it reads the file can't extend its lease any more, so it isn't seen again until it claims the next job.
- The 2 seconds include waiting for a free connection of the server's pool. A server that can't reach the database when it starts exits, and Caddy then answers `502`.

## Log

The server logs one JSON object per line. The access log has one line per API request: method, path, route pattern (`route`, for example `/api/v1/observations/{oid}`, empty when the path matches no operation), query without the token, status, size and duration. While traces are on, every line written within a request also has its `trace_id` and `span_id`. Only the rare warnings of Go's own HTTP server don't, because it doesn't say which request they belong to.

## Traces

With `OTEL_EXPORTER_OTLP_ENDPOINT` set, every API request is recorded as an OpenTelemetry trace and sent to the collector at that address. Compose sets it when observability is on (see [`../deploy/grafana/README.md`](../deploy/grafana/README.md)). Without it, no trace is recorded and no exporter is set up.

- **A request's span** is named after its method and route pattern, for example `GET /api/v1/prices`. It has the method, the route and the status, and is an error when the status is a 5xx.
- **Each database query is a span below it,** named after its first word, with the statement's text. It lasts until the last row is read. A failed one is an error with Postgres's error code. `BEGIN` and `COMMIT` are queries too.
- **Not traced:** the health check, the web app's files, the media cleanup, the migrations and the query for the queue's metrics.
- **An upload's trace goes on in the worker.** The server stores the trace context of the request (for a file sent in chunks: the one that completed it) with each job, in the column `jobs.trace_context`, in the W3C's `traceparent` format. It is null when no trace is recorded. `claim_job` returns it, and the worker adds its spans to the trace (see the [worker README](../worker/README.md), "Traces").
- **Never recorded:** the URL, the query string, headers, the client's address, the arguments of a query, and the text of an error, which can quote values. The log has the error's text.
- **Trace headers sent by a client are ignored:** every request starts a new trace.
- **The app doesn't wait for the collector.** Spans are sent in the background, at most 5 seconds later, from a buffer for 2,048 of them, and dropped when it is full. What the collector doesn't accept is dropped too and not sent again. That is logged as `sending traces failed`, at most once a minute together with failures to send metrics. Stopping the server waits up to 3 seconds for the last ones.

## Metrics

With `OTEL_EXPORTER_OTLP_ENDPOINT` set, the server also sends metrics to the collector, once a minute. Without it, nothing is measured. Most of them are in the dashboard `../deploy/grafana/dashboards/server.json`, those of the queue and the workers in `worker.json`, and the size of the uploaded files in `host.json`. In Grafana, the names have underscores instead of dots, and an ending for the unit and the kind of metric:

| Metric | Name in Grafana | Labels |
| ------ | --------------- | ------ |
| `http.server.request.duration` | `http_server_request_duration_seconds_count`, `…_sum`, `…_bucket` | `http_request_method`, `http_route`, `http_response_status_code` |
| `api.failures`: requests answered with a 5xx | `api_failures_total` | `http_request_method`, `http_route` |
| `api.problems`: requests answered with a problem | `api_problems_total` | `problem_type`, for example `queue-full`; `too-many-requests` is the limit for creating alliances |
| `upload.files`: uploaded files by what became of them | `upload_files_total` | `outcome`: `accepted`, `duplicate`, or the reason of a rejected one, for example `file_too_large` |
| `upload.file.size`: accepted files, without duplicates | `upload_file_size_bytes_count`, `…_sum`, `…_bucket` | `kind`: `image` or `video` |
| `queue.jobs`: jobs in the queue | `queue_jobs` | `state`: `waiting` or `processing` |
| `queue.oldest_waiting.age`: time since the oldest waiting job was queued, 0 without one | `queue_oldest_waiting_age_seconds` | |
| `media.stored`: total size of the uploaded files, without the pictures of recordings' frames | `media_stored_bytes` | |
| `workers.configured`: `WORKER_COUNT` | `workers_configured` | |
| `db.client.connection.count`, `….max`: the server's connection pool | `db_client_connection_count`, `db_client_connection_max` | `db_client_connection_state`: `idle` or `used` (only the count) |
| `db.client.connection.waits`, `….wait_duration`: queries that found no free connection, and the total time they waited | `db_client_connection_waits_total`, `db_client_connection_wait_duration_seconds_total` | |
| `go.…`: memory, goroutines and settings of the Go runtime | `go_memory_used_bytes`, `go_goroutine_count`, … | `go_memory_type` (only the memory in use) |

- **No label tells who a request came from:** no alliance, observation, job, address or token. A path that matches no operation is counted without a route, and a method that isn't known as `_OTHER`.
- **Requests** are the same ones that are traced: not the health check and not the web app's files. One bucket ends at 2 seconds, which is when a request for prices or routes counts as slow.
- **The counters of failures, problems and files start at zero** for each value of their labels, so that the first one shows as an increase. One within the first minute after a start can still be missed, because that is when the first values are sent. Requests by status don't start at zero: an operation's first request with a new status doesn't show in a rate. To count failed requests, use `api_failures_total`.
- **Files are counted when the answer lists them,** also when every one of them was rejected. A file too large to be sent in chunks counts when the start is refused. Completing an accepted upload again doesn't count. An upload that was turned away, for example because the queue was full, or that broke off counts only as a problem.
- **The four figures from `queue.jobs` to `workers.configured`** are taken when metrics are sent: the first three with one query, `workers.configured` from the setting. A job whose lease has run out counts as `waiting`, and its age is still the time since the upload. When the database doesn't answer within 2 seconds, all four are left out, which is logged as `measuring the queue failed`. Prometheus shows the last value for up to five more minutes.
- **The app doesn't wait for the collector here either.** Failures are logged as `sending metrics failed`. Each value is the total since the server's start, so a failure only leaves a gap. What was counted since the last successful time is lost if the server stops before the next one.

## Access

- The token comes from `Authorization: Bearer <token>` or `?token=<token>`. Both present and different: `400`.
- Missing, unknown or rotated tokens all get the same `401`. A valid token whose role the operation doesn't allow gets `403`.
- The roles each operation allows are read from the contract: `security: []` means no token, otherwise `x-roles`.
- Admin and edit tokens are stored as SHA-256 hashes only. Member tokens are stored as a SHA-256 hash (for lookup) and encrypted with AES-256-GCM under `MEMBER_TOKEN_KEY`, so the member link can be shown again.
- An edit token (`uwe_…`) covers the observations its upload created and allows only `PATCH` and `DELETE` on them (`403` on other observations). It never expires and doesn't change when the links are rotated. Once all its observations are deleted it is unknown: `401`. So is the one that was replaced when completing a chunked upload was repeated.
- `POST /alliances/links:rotate` (admin) replaces the member and admin tokens and answers the new links. The old ones get `401` from then on, including the admin token that made the call. Edit tokens, observations and prices stay.
- `DELETE /alliances` (admin) deletes the alliance's row, which takes its observations, readings, jobs, edit tokens, unfinished uploads and queue turn with it, commits, then removes its media folder `<MEDIA_DIR>/<alliance id>` with the uploaded files and the pictures (a folder that can't be removed is left to the cleanup). Its tokens get `401` from then on.
- `POST /alliances` is rate-limited per client: at most `ALLIANCE_CREATE_MAX_PER_HOUR` created alliances within any hour, then `429` (problem type `too-many-requests`) with `Retry-After` in seconds until the oldest of them is an hour old. Only created alliances count, not refused requests. A client is an IP address; IPv6 addresses count by their /64 network. A request from a private or loopback address came through Caddy, and its client is the last address in `X-Forwarded-For` (the one Caddy set); a request from a public address came directly, and the header is ignored. Behind a web hosting, Caddy sets the address that the web hosting names, so its clients are counted separately too. The counts are kept in memory, so a restart resets them. Clients reaching Caddy over IPv6 keep their address because Caddy's network has IPv6 (`edge` in `compose.yaml`). In a network without it, for example one from before an update, Docker's proxy hands Caddy its own address, and they all share one count; see "Running it" in the [main README](../README.md). The same goes for clients on the host itself that connect to `localhost`, and for all clients with Docker Desktop.
- The `token` query parameter is never logged: the access log drops it, and requests are passed on without it. Headers aren't logged.

## Uploads

- `POST /uploads` takes `multipart/form-data` parts named `files`. The body is read as a stream: each file goes to a temporary file in `<MEDIA_DIR>/.tmp` while its SHA-256 is computed, and is never held in memory whole.
- The type comes from the file's first bytes (PNG, JPEG, WebP; MP4 and MOV by the `ftyp` box's major brand), never from its name or the part's content type.
- Each file is checked from its headers only, without FFmpeg or decoding, after it is written to the temporary file. Rejected files get no observation; their reason is one of:
  - `unsupported_media_type`: another type, including HEIF images, audio-only MP4 and an MP4/MOV without a video track;
  - `file_too_large`: over `UPLOAD_MAX_FILE_BYTES`, or wider or taller than `UPLOAD_MAX_DIMENSION` pixels. Images are measured on their longer side, so EXIF rotation doesn't matter; videos by their video track's size (`tkhd`);
  - `video_too_long`: longer than `UPLOAD_MAX_VIDEO_SECONDS` by the movie header (`mvhd`), wherever `moov` is in the file;
  - `unreadable`: the headers don't parse (cut off, damaged). A file whose headers parse but whose content is damaged is accepted and fails in the worker.
- A request may hold at most 20 files (`400` otherwise). Its body may be at most `UPLOAD_MAX_REQUEST_BYTES`: a larger declared `Content-Length` gets `413` before the body is read, a body without one gets `413` as soon as it passes the limit.
- `captured_at` comes from, in this order: the EXIF `DateTimeOriginal`, `DateTimeDigitized` or `DateTime` (JPEG APP1, PNG `eXIf`, WebP `EXIF`), with its `OffsetTime*` tag if there is one; the creation time in the movie header (UTC); the upload time. Dates in file names (`Screenshot_20251103-174706`) aren't used: they are the phone's local time, of an unknown zone. EXIF times without an offset are taken as UTC. Times before 2000 are ignored; a time after the upload is replaced by the upload time.
- **Duplicates:** observations are unique per (alliance, SHA-256 of the file). A file the alliance already has, also earlier in the same request, returns the existing observation with `duplicate: true` and `editable: false`; nothing is stored and no job is created. The check runs when committing, so concurrent uploads of the same file also end with one observation.
- Accepted files are renamed to `<MEDIA_DIR>/<alliance id>/<observation id>.<ext>` before their observations and jobs are committed, all files of a request in one transaction, so there is never an observation without its file. The commit notifies `uw_jobs`, which wakes waiting workers. If the request fails or is interrupted, nothing is committed and its files are removed. The files of a duplicate are removed after the commit.
- **Edit token:** the answer carries one `edit_token` covering every observation the request created (those with `editable: true`), shown only this once. It is left out when no file was new (only duplicates).
- The answer is `202` when at least one file was accepted, new or duplicate. Otherwise `415` when no file has a supported type, `413` when every file is too large, else `400`; the problem lists each file's reason under `errors`.
- **Queue caps:** an alliance may have at most `QUEUE_MAX_PER_ALLIANCE` files waiting for or in processing (observations `queued` or `processing`), all alliances together `QUEUE_MAX_TOTAL`. A video counts as one file; duplicates and rejected files don't count. The caps are checked twice, both times answering `429` with the problem type `queue-full`:
  1. before the body is read: when the alliance or the server is already at its cap;
  2. when committing: when the request's new files would take the alliance or the server over its cap. The whole request is refused and its files are removed. Commits lock the alliance's row and then take a server-wide advisory lock, so concurrent uploads can't together exceed a cap.

  The detail names the alliance's cap, or says only "Server busy" for the server's cap, without anything about other alliances. `Retry-After` is ⌈jobs ahead × 2 s ÷ `WORKER_COUNT`⌉, between 30 s and 10 min; the jobs ahead are the alliance's own for its cap, so other alliances' load doesn't show, and every job on the server for the server's cap.
- Videos are stored and queued like images; the worker doesn't process them yet.

### In chunks

A file that is too large for one request is sent in chunks: `POST /uploads/chunked` starts the upload, `PUT /uploads/chunked/{uid}/chunks/{number}` sends each chunk, and `POST /uploads/chunked/{uid}/complete` completes it. `DELETE /uploads/chunked/{uid}` gives it up. The file becomes one observation with one job, the same as when it is sent whole.

- **Start:** a file over `UPLOAD_MAX_FILE_BYTES` gets `413`, and a full queue `429`, before anything is sent. The answer has the chunk size, `UPLOAD_CHUNK_BYTES`. It stays the same for this upload, also when the setting changes.
- **Limits:** an alliance may have at most `UPLOAD_UNFINISHED_MAX_PER_ALLIANCE` unfinished uploads, all alliances together `UPLOAD_UNFINISHED_MAX_TOTAL`. At a limit the start gets the same `429` as with a full queue, with a `Retry-After` of always 60 s. The detail names the alliance's own limit; for the server's it only says that the server is busy. Starts are serialised, so parallel ones can't together exceed a limit. Unfinished uploads don't count towards the queue caps.
- **Chunks** may come in any order, and again; the last one sent counts. Each goes to a temporary file first and is renamed to `<MEDIA_DIR>/<alliance id>/<upload id>/<number>.part` once it is whole, so one that breaks off changes nothing. A wrong size or an unknown number is a `400`.
- **Completing** copies the chunks into one file and then does the same as `POST /uploads`: the same checks, the same answer with one file in it, and its own edit token. With chunks missing it is a `409` that names them. With a full queue it is a `429`, the chunks are kept, and only this step has to be repeated. Uploads are completed one after another, so the disk needs room for one more copy of a file at most.
- **An accepted upload can be completed again** until it expires, in case the answer got lost. The answer has the same observation, with the status it has now, and a new edit token. Only hashes of edit tokens are stored, so the first one can't be shown again; it stops working. No second observation or job is made, and the file isn't counted again. Once the chunks are put together, the file is accepted also when the client is gone. The upload isn't unfinished any more: its chunks are deleted, it frees its place, and more chunks get `404`. Once its observation is deleted, completing gets `404` too.
- **A refused file or a duplicate** ends the upload: its chunks are deleted, and its ID gets `404`. A client that lost this answer has to send the file again to get it.
- **Discarding** deletes the upload and its chunks at once, and frees its place. It waits for an upload that is just being completed. When the file was already accepted, discarding deletes its observation, whatever its version is, until the upload expires: a client that lost the answer doesn't know that there is one. Any member token may do this, but only with the upload's ID, which only the client that started it was told.
- **An unfinished upload expires** `UPLOAD_UNFINISHED_MINUTES` after its last whole chunk, or after its start when there is none. From then on its ID gets `404` and it doesn't count towards the limits. Its row and its chunks stay until the next media cleanup. One that expires while it is being completed is completed all the same.
- **The upload time is the start,** also for `captured_at` when the file has no time of its own.
- **Unfinished uploads** are in the table `chunked_uploads`, with the chunks that have arrived, so a restarted server goes on with them. An accepted one stays there with its observation until it expires. They belong to the alliance: any of its member and admin tokens may go on, also after the links were replaced. Tokens of other alliances get the same `404` as for an unknown ID.

## Media cleanup

Every 15 minutes (and at startup) the server removes the expired uploads from the table and what is left over from the media folder: files over an hour old, which are temporary files in `.tmp`, and uploaded files at `<alliance id>/<observation id>.<ext>` and pictures at `<alliance id>/<observation id>_<frame_ms>ms.jpg` whose observation doesn't exist (interrupted uploads, deleted observations or alliances, a recording deleted while a worker was saving its pictures, a crash), and, however old, chunks at `<alliance id>/<upload id>/<number>.part` whose upload was completed, has expired or ended. Files of uploads still in progress, also the chunks of an unfinished one, are never removed, however long the upload takes, and files and pictures with an observation never are, also when no reading points to a picture any more. Other files in the folder are left alone.

## Queue

The jobs table and the functions the workers call are created by the migrations (`internal/db/migrations/0002_observations_queue.sql`, `0004_fair_queue.sql`, `0008_workers_last_seen.sql`, `0009_job_trace_context.sql`, `0013_places_of_readings.sql`, `0014_language.sql`, `0015_versions.sql`):

| Function | What it does |
| --- | --- |
| `claim_job(worker_id text, lease interval)` | Takes the next waiting job, or one whose lease has expired: sets the lease, counts the attempt and marks the observation `processing`. Returns `job_id, attempt, observation_id, kind, content_type, media_path, trace_context, queued_at`, or no row. `media_path` is relative to the media folder. The last two are the same on every attempt: the trace of the upload (see "Traces") and when the job was queued. Either way it records that the worker was seen (see "Health"). |
| `extend_job(job_id bigint, attempt int, lease interval)` | Renews the lease of a claimed job, to expire `lease` from now, and records that its worker was seen. `false` when the job is gone or was claimed again since. |
| `complete_job(job_id bigint, attempt int, result jsonb)` | Validates `result` against the result-document schema (`SQLSTATE 22023` with the problems if it doesn't match), inserts its readings, marks the observation `done` and deletes the job, in one transaction. `false` when the job is gone or was claimed again since. |
| `fail_job(job_id bigint, attempt int, error text)` | Marks the observation `failed` with the error and deletes the job. `false` when the job is gone or was claimed again since. |

- **Turns:** alliances take turns. `claim_job` takes the oldest job of the waiting alliance whose last turn lies furthest back (`queue_turns`); of alliances that never had a turn, the one whose oldest waiting job is the oldest goes first. So one alliance's batch of 20 doesn't hold up another alliance's single file. It uses `FOR UPDATE SKIP LOCKED`, so workers never wait for each other's claims.
- **Leases and attempts:** the worker extends its lease while it works. When a lease expires, the job is waiting again and the next claim takes it over as a new attempt; the earlier attempt's `complete_job`, `fail_job` and `extend_job` then do nothing. A job gets at most 3 attempts: when the lease of the third expires, the next `claim_job` marks the observation `failed` with an error message and deletes the job. `fail_job` ends a job at once, on any attempt: the worker calls it for files it can't process, which a retry wouldn't change.
- The result-document schema is the shared [`../api/result-document.schema.json`](../api/result-document.schema.json). The server embeds a copy (`internal/db/result-document.schema.json`; a test fails while the copies differ, and the image copies the shared file over it) and writes it to the `json_schemas` table at every start. `jsonschema_errors` in the migrations validates against it in plain PL/pgSQL; it supports the keywords the schema uses and raises on any other, so a schema change that needs a new keyword fails loudly.
- **Places of a reading, and the old form:** `readings.locations` has the list of a reading's places as JSON, as in the result document. Readings added by hand have an empty one, and edits don't change it. The columns `frame_ms` and `bbox`, which held the one place a reading had before, are still filled, with the first place that matches, and `complete_job` still takes documents with one `location` per reading. This server needs neither. They are there because going back to an earlier version doesn't undo migrations: that version's server reads the two columns, and its workers write the old form. Which form is accepted depends on the schema in `json_schemas`, which the running server writes. So server and workers have to be of the same version.
- **Language:** `complete_job` stores the document's `language` in `observations.language`, and an edit doesn't change it. It is null when no known screen was seen, and while the upload isn't done. The migration gave English to the finished uploads with a known screen, since only English was read until then. The current schema requires the field. Under the schema of an earlier version, which doesn't know it, a document is stored without a language, so going back stays possible. Uploads read in that time keep having none.
- The workers connect as the role `uw_worker`. At every start the server creates it if needed, sets its password from `WORKER_DB_PASSWORD` (sent as a SCRAM verifier, never in plain text) and grants it `EXECUTE` on the four functions and nothing else. The functions run as their owner (`SECURITY DEFINER`, fixed `search_path`); the migrations' other functions aren't executable by `PUBLIC`.
- `server migrate` runs only the migrations and the role setup, then exits; it needs `DATABASE_URL` (or the libpq variables) and `WORKER_DB_PASSWORD`, and takes `DEBUG_DB_PASSWORD` and `MONITOR_DB_PASSWORD`. The worker's integration test uses it.

## Debug role

If `DEBUG_DB_PASSWORD` is set, the server also creates the role `uw_debug` at every start and sets its password, the same way as the workers' role. If it isn't set, the role isn't created, and one that an earlier start created loses its login and password. How to connect is in the [main README](../README.md), "Looking into the database".

- It may only `SELECT`: whole tables, but in `alliances` and `edit_tokens` only the columns without token hashes and the encrypted member token. The grants are in `internal/db/debug.go` and are set anew at every start.
- **A new table is hidden from it until it is granted.** So is a new column of `alliances` or `edit_tokens`. A test fails until the new table is granted or its columns are listed as hidden (`hiddenFromDebug`). A new column of any other table is readable at once.
- `default_transaction_read_only = on` and `statement_timeout = 30s` are defaults that a session can change. The missing privileges are what protects the app's data.

## Monitoring role

If `MONITOR_DB_PASSWORD` is set, the server also creates the role `uw_monitor` at every start, by the same rules as `uw_debug`. The collector reads Postgres's statistics with it (see [`../deploy/grafana/README.md`](../deploy/grafana/README.md), "Metrics").

- It is a member of Postgres's own role `pg_read_all_stats`: sizes, activity, locks, and how often queries ran and how long they took. It may read none of the app's tables. Like every role that sees the activity, it could read the text of running queries. The app's have placeholders instead of values, and the collector doesn't send any.
- **Query statistics:** the server also creates the extension `pg_stat_statements`, in a schema of its own, `monitoring`, so that the other roles don't see it. For that, the server's user must be a superuser. The statistics can only be read if Postgres loads the extension at its start, which `compose.yaml` does. The extension stays when the password is removed.
- `lock_timeout = 2s`: the size of a table can't be read while a transaction has locked it completely. Without the limit, the collector would wait and get no other figures either.

## Prices

`GET /prices` is calculated from the readings when it is read; prices are never stored (`internal/prices`).

- The current price cycle runs from the latest reset in `PRICE_RESET_TIMES_UTC` to the next one (the 20:00 cycle until 08:00 the next day). `valid_until` is the next reset. At the reset the earlier readings stop counting, without any write.
- Readings that count: not rejected, from observations captured in the current cycle.
- **Price and percentage** per (city, good):
  1. the admin-edited reading edited most recently;
  2. else the uploader-edited reading edited most recently;
  3. else the OCR readings vote on the (price, percentage) pair, each weighted by the lower of its price and percentage confidences. A tie goes to the pair captured most recently. Sums of weights closer than 10⁻⁶ tie, as confidences are stored in single precision.

  `edited_by` names the editor when an edited reading wins. `conflict` is set when a reading disagrees with the winner. `captured_at` is the newest capture of the readings that agree, `readings` counts all that count.
- **Stock:** `current_stock` is the stock of the newest captured reading that has one, edited or not (an edit changes only its own reading); `max_stock` is the highest, using edited values. Sold out is `0`, and counts as a stock.
- **Sources:** `price_source` is the winning edited reading, or else the agreeing OCR reading with the highest confidence. `current_stock_source` and `max_stock_source` are the readings that set those values, null when no reading has a stock. Ties (same capture, confidence or stock) go to the newest capture; equal captures are ordered by observation and reading id, so the answer never changes between requests.
- CSV (`?format=csv`, or `Accept: text/csv`) has the `Price` fields as columns, the sources as `*_source_observation_id` columns holding the observation id, empty when null. `city` and `item` filter both formats.

## Coverage

`GET /coverage` is calculated from the current cycle's prices (the ones `GET /prices` shows) when it is read, so after a reset every city is without prices again, without any write.

- One entry per city of the rules file: its number of prices, the goods without a price (`items_missing`, by name), the prices in conflict, and `last_captured_at`, the capture time of the city's newest reading with a stock, where its current stocks come from, whether or not that reading agrees with the price (null when no reading of the city has a stock).
- Cities without prices come first, then by fewest prices; equal ones by name. `summary` counts all cities, those with at least one price and those without. `valid_until` is the next reset.
- CSV (`?format=csv`, or `Accept: text/csv`) has the columns `city,prices,items_missing,conflicts,last_captured_at`, the missing goods joined with `;`, `last_captured_at` empty when null.

**Alliance stats** in `GET /alliances` count the current cycle: cities with a price, prices, prices in conflict, observations captured in the cycle and, of those, the ones `queued` or `processing`. `last_upload_at` is the alliance's latest upload, of any cycle.

## Routes

`GET /routes` ranks routes by `net_gain` from the current cycle's prices, when it is read. `gain_per_capacity` is `net_gain / capacity`, rounded to two decimals.

- A route has at most `legs` sailings, 1 to 10 (default 1); anything else is `400`. `limit` is 1 to 50 (default 10).
- At each stop the ship sells, then buys for the next stop, where everything bought is sold; the last stop only sells. Every stop trades something, except a start city given as `from`, which may be left empty-handed. The last stop sells something.
- A good is bought in a city only if its price there has a known `current_stock`. Cities buy every good but sell only some, so a price read only from the Sell tab or the Products Info popup (`current_stock: null`) is never bought, in any calculation mode. Any price can be sold into.
- Each sailing's hold is filled greedily by gain per unit of weight, with integer quantities; a visit holds nothing back for a later one. The calculation mode, `stock`, says how a city's stock limits a purchase:
  - `ignore`: stock isn't checked; only capacity limits a purchase, so sold-out goods are bought too.
  - `current` (the default): at most the city's `current_stock`, the stock last seen, less what the route bought of that good in that city on earlier visits. Sales add nothing to what is left, and cities don't affect each other; when nothing is left, as for a sold-out good, nothing is bought.
  - `restock`: at most the city's `max_stock`, the highest stock seen this cycle (not necessarily the city's real maximum), at every visit, as if a restock ticket were used each time. A `max_stock` of `0` buys nothing.

  Any other `stock` is `400`. The old `use_stock` is ignored like any unknown parameter.
- A stop's purchases (`buy`) come in the order the hold was filled, ties by the good's name. Clients rely on this order: the contract promises it.
- Goods on board (`items=<item>:<quantity>`, repeatable, quantities of one good add up) can be sold at any stop with a price for them, counting their full sale price; whatever is still on board at the end counts as 0. Their weight above `capacity` is `422`, and so are more than 8 different goods on board that sell somewhere (the search doubles with each). Unknown goods, malformed entries and parameters outside the contract's limits are `400`.
- In `ignore` and `restock` the search is exact over the sequence of cities and where to sell the goods on board; each sequence of cities appears once, with its best plan. Equal gains have no particular order.
- In `current`, what a sailing can buy depends on the route so far, and an exact search takes far too long. The search goes sailing by sailing: after each, it goes on only from the 1000 beginnings with the highest estimate of what they can still gain (their gain so far, plus at most what the rest could gain if nothing were subtracted), each with its 2 most promising ways of having sold the goods on board. Routes still come out ranked by their real `net_gain`, each sequence of cities once, but they need not be the best. Compared with the exact search on full markets of every city and good, they mostly lost nothing; at 8 to 10 sailings they lost under 1 % of the gain at a rank on average, and at worst 7 % in one case.
- In `current`, once 1.5 seconds of searching have passed after a sailing, routes sail no further: the answer has the routes found so far, which may have fewer than `legs` sailings. `searched_legs` in the answer says how many sailings the routes were searched for: `legs`, or fewer when the search was cut short.
- Goods with an unknown weight (`null` in the rules file) are never bought or sold. A route warns about them when they are on board or would gain on one of its sailings, if the calculation mode lets the route buy them there. It also warns about each trade whose price has conflicting readings.

## Observations

`GET /observations` and `GET /observations/{oid}` calculate reading statuses when they are read, never stored, so a reading expires at the reset without any write:

- `rejected` as stored; else `expired` when its observation was captured outside the current cycle; else `current` when it has the current price and percentage of its (city, good), and `conflict` when not (also when it lacks a city, good, price or percentage).
- The counts per observation (`summary`) are of these statuses; `warnings` counts the readings with at least one warning. `edited_by` is `admin` if an admin edited any reading, else `uploader` if the uploader did.
- `needs_review=true` lists the observations that need a review: captured in the current cycle, with at least one reading that is `conflict` or `rejected` and that nobody has edited. Warnings don't matter. `needs_review=false` lists all others. At a reset, no observation of the ended cycle needs a review any more, again without any write. An edited reading can still be `conflict`, and `summary` counts it as such. Statuses are calculated in SQL (`internal/observations/list.go`) against the consensus the price engine computes in Go, so that filters and pages agree with the counts.
- The list is ordered newest capture first, ties by id. `next_cursor` is the position after the page's last observation (capture time and id), so pages hold every observation exactly once, also when new uploads arrive meanwhile, as long as no capture time is corrected in between. `limit` is 1–200, default 50; `id` may be repeated up to 200 times.
- CSV (`?format=csv`, or `Accept: text/csv` without `format`) has the contract's columns and isn't paged: every observation that passes the filters, from `cursor` on; `limit` doesn't apply. Cells that a spreadsheet would take for a formula (`=`, `+`, `-`, `@`, tab, CR first) get a leading `'`.
- `language` is the code of the language the upload was read in, or null (see "Language" under the queue). The contract's closed list of them has to equal the rules file's; the worker's `scripts/check_rules_contract.py` checks that in CI. The CSV doesn't have it.
- `media_url` is `/api/v1/observations/<id>/media`, or null when the observation has no media file. The client adds the token (`?token=` in `<img>` and `<video>` tags).
- `preview_url` is `/api/v1/observations/<id>/frames/<frame_ms>` with the earliest frame that one of a recording's readings has a place in, rejected ones included. It is null without such a reading: for screenshots, and for recordings that aren't done or in which nothing was found. It comes from the readings alone, so the picture itself can be missing (`404`).

`GET /observations/{oid}/media` serves the file with the content type detected at upload, through `http.ServeContent`: `Range` (206, multipart ranges, 416 as a problem with `Content-Range: bytes */<size>`), `If-None-Match` / `If-Range` against a strong `ETag` (the file's SHA-256), `If-Modified-Since` against the upload time (`Last-Modified`). It sends `Cache-Control: private, no-cache` and `X-Content-Type-Options: nosniff`. A file missing from the folder is `404`, like an observation of another alliance.

`GET /observations/{oid}/frames/{frame_ms}` serves the picture of a recording's frame, a small JPEG at `<MEDIA_DIR>/<alliance id>/<observation id>_<frame_ms>ms.jpg`. The workers save one for each frame that a reading has a place in (see "Screen recordings" in the [worker README](../worker/README.md)). Nothing in the database says which pictures there are. Conditional requests and headers are as for the media operation, but the `ETag` is the SHA-256 of the picture, calculated for each request, and `Last-Modified` is the time of the file. A frame without a picture is `404`, like a screenshot and a recording of another alliance.

## Edits

`PATCH /observations/{oid}` and `DELETE /observations/{oid}` take the admin token, or the edit token of the upload that created the observation.

- `PATCH` changes `captured_at` and the readings, all or nothing. Each entry of `readings` is told apart by its fields: `id` with `delete: true` deletes the reading, `id` with fields updates it, no `id` adds one. The answer is the observation as it is now, with statuses and counts calculated again.
- **Both need the newest version.** An observation has a `version`, from 1, which `GET /observations/{oid}` returns. It goes up with every edit, and when the workers finish the observation, `done` or `failed` (a trigger does that, `0015_versions.sql`). It doesn't when a worker claims the job, so a waiting upload can still be deleted while it is read. The parameter `version` says which one a change is based on. If it isn't the newest, the answer is `409` with the type `/problems/outdated-version`, and nothing is changed: nobody overwrites or deletes what they haven't seen. It is compared while the observation's row is locked, so of several changes at the same time only one is stored. Without the parameter it is a `400`. An earlier version of the server doesn't raise it with its edits.
- **Checks:** an updated reading is checked again as a whole (its current values with the change applied), an added one as given, against the rules file: a city and a good of the game, a price and a percentage, the percentage in the plausible range, `price × 100 ÷ base price` at most 0.51 away from the percentage, so that an exact half fits both beside it (skipped while the good's base price is unknown), and a stock in the plausible range, `0` (sold out) or `null`. Readings carry no weight, so there is no weight check. `captured_at` must lie between 2000 and the upload time. Any failure answers `422`, with one entry per problem in `errors` pointing at the field in the request body (`/readings/1/price`, `/captured_at`; for a price that doesn't fit its percentage, at whichever of the two the change set), and nothing is stored. A body of the wrong shape (unknown fields, wrong types, `delete: false`, an added reading without its city, good, price or percentage) is `400`.
- Updated and added readings get `edited_by` (`uploader` with the edit token, `admin` with the admin token) and `edited_at`, and are no longer rejected. An update changes only the values: the OCR's raw text, confidence and engine stay, and so do the reading's places. Added readings have none of these, and get the ids `a_01`, `a_02`, …, which aren't given out again after a deletion.
- **Confirming:** an update with the values that the reading already has is an edit like any other. It sets `edited_by` and `edited_at`, so the reading needs no review any more and its price wins by the rules in "Prices", also against a surer one of the OCR. The web app's "Confirm values" sends it. The API doesn't tell such a reading from a corrected one. The checks are the same: values that fail them can't be confirmed.
- An observation `queued` or `processing` can't be changed: `409` with the type `/problems/conflict`, so the worker can't overwrite an edit.
- `DELETE` removes the observation with its readings and job, commits, then removes the media file and the pictures of a recording's frames (files that can't be removed are left to the cleanup). An edit token none of whose observations is left is removed with the last one.

## Rules file

The game data comes from the shared rules file [`../rules/rules.json`](../rules/rules.json). The server builds in a copy of it and of its schema (`internal/rules/`; a test fails while the copies differ, and the image copies the shared files over them). `RULES_FILE` names another rules file. At startup the file is checked against the built-in schema, and for what the schema can't express (each good listed once, ranges in order, no language listed twice, and each language with a name of its own for every city and good, accents ignored); a file that fails stops the server with the problems. Its `languages` are for the worker and the web app; the server only checks them.

## Operator commands

### New admin link

When an alliance's admin link is lost, for example because the answer to `POST /alliances/links:rotate` never arrived, the operator gives the alliance a new one:

```sh
server new-admin-link <alliance-id>
```

It replaces the alliance's admin token with a new one, stores only its hash, and prints the new admin link `https://<DOMAIN>/#uwa_…` on stdout. The old admin link gets `401` from then on. The member link, edit tokens, observations and prices stay. Hand the link to the alliance's admin over a private channel: it is shown only this once.

- It reads the same configuration as the server (the variables in "Configuration", including `DATABASE_URL` or the libpq variables and `DOMAIN`). It connects to the database directly, so it doesn't need a running server, and it doesn't run the migrations.
- An unknown alliance ID prints `no alliance has the ID "…"` on stderr and exits with `1`; missing configuration or an unreachable database also exit with `1`, a missing argument with `2`.
- The alliance ID is the `id` that `GET /alliances` answers with the member link, or can be looked up by name in the database: `docker compose exec postgres psql -U uw -d uw -c 'SELECT id, name, created_at FROM alliances'`.

In the Compose stack, from the repository root:

```sh
docker compose exec server /server new-admin-link <alliance-id>   # while the server runs
docker compose run --rm server new-admin-link <alliance-id>       # while it is stopped; starts Postgres if needed
```

## Configuration

Environment variables:

| Variable           | Default | Meaning |
| ------------------ | ------- | ------- |
| `DOMAIN`           | required | Public host name; links point to `https://<DOMAIN>/#<token>`, also when the stack is behind a web hosting. |
| `MEMBER_TOKEN_KEY` | required | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts member tokens. |
| `DATABASE_URL`     | empty   | Postgres connection string. When empty, the libpq variables (`PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `PGSSLMODE`, …) are used; Compose sets those. The user must be allowed to create roles, and be a superuser if `MONITOR_DB_PASSWORD` is set. |
| `WORKER_DB_PASSWORD` | required | Password of the workers' database role `uw_worker`; at least 16 printable ASCII characters (`openssl rand -hex 32`). |
| `DEBUG_DB_PASSWORD` | empty | Password of the read-only database role `uw_debug`, with the same rules as `WORKER_DB_PASSWORD`; see "Debug role". Empty: nobody can log in as this role. |
| `MONITOR_DB_PASSWORD` | empty | Password of the role `uw_monitor`, which reads Postgres's statistics; same rules as `WORKER_DB_PASSWORD`. Empty: nobody can log in as this role; see "Monitoring role". |
| `MEDIA_DIR`        | required | Folder for uploaded files and the pictures of recordings' frames. |
| `WORKER_COUNT`     | `1`     | Number of OCR worker processes; feeds the `Retry-After` of a full queue, and is sent as a metric. |
| `ALLIANCE_CREATE_MAX_PER_HOUR` | `5` | Alliances one IP address (IPv6: /64 network) may create within an hour; more get `429`. |
| `QUEUE_MAX_PER_ALLIANCE` | `30` | Files of one alliance waiting for or in processing; more get `429`. |
| `QUEUE_MAX_TOTAL`  | `150`   | Files of all alliances together waiting for or in processing; more get `429`. |
| `UPLOAD_MAX_FILE_BYTES` | `500000000` | Largest file accepted; larger files are rejected as `file_too_large`. |
| `UPLOAD_MAX_REQUEST_BYTES` | `100000000` | Largest upload request body, all files together; a larger request gets `413`. |
| `UPLOAD_CHUNK_BYTES` | `50000000` | Size of each chunk of a file that is sent in chunks. The server doesn't start when it is over `UPLOAD_MAX_REQUEST_BYTES`. |
| `UPLOAD_UNFINISHED_MAX_PER_ALLIANCE` | `5` | Unfinished uploads, of files sent in chunks, that one alliance may have; more get `429`. |
| `UPLOAD_UNFINISHED_MAX_TOTAL` | `20` | Unfinished uploads of all alliances together; more get `429`. With the largest files, they take this many times `UPLOAD_MAX_FILE_BYTES` on the disk: by default 20 files of 500 MB, which are 10 GB. Those that expired since the last media cleanup come on top. |
| `UPLOAD_UNFINISHED_MINUTES` | `30` | Minutes after its last whole chunk until an unfinished upload expires, from 1 to 1440. An accepted one can be completed again for as long. |
| `UPLOAD_MAX_DIMENSION` | `4096` | Largest width or height in pixels of an image or video; larger files are rejected as `file_too_large`. |
| `UPLOAD_MAX_VIDEO_SECONDS` | `180` | Longest video accepted; longer ones are rejected as `video_too_long`. |
| `PRICE_RESET_TIMES_UTC` | `08:00,11:00,14:00,17:00,20:00` | Daily price resets, UTC. |
| `RULES_FILE`       | built-in copy | Path of the shared rules file; see "Rules file". |
| `LISTEN_ADDR`      | `:8080` | HTTP listen address. TLS is Caddy's job. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | empty | Address of an OpenTelemetry collector that takes OTLP over HTTP, for example `http://alloy:4318`; see "Traces" and "Metrics". Empty: neither is recorded. |
| `WEB_DIR`          | empty; `/web` in the image | Folder of the built web app (`frontend/dist`), served at `/`; see "Web app". Empty serves the API only. |

For Compose, the variables go into `../.env`; see [`../.env.example`](../.env.example).

## Tests

The tests run the whole server in-process and send it HTTP requests (Seam 1). They need a real Postgres; each test creates its own database and drops it afterwards. Nothing is mocked. The worker is replaced by calling `claim_job`, `extend_job`, `complete_job` and `fail_job` directly, connected as the worker role, with prepared result documents; each prepared document is first checked against the shared schema with an independent JSON Schema implementation (Seam 3). The server's clock is a test clock that starts at 2026-11-30 12:34 UTC.

```sh
docker run -d --rm --name uw-test-pg -p 55432:5432 -e POSTGRES_PASSWORD=test postgres:18.7-alpine
export TEST_DATABASE_URL='postgres://postgres:test@127.0.0.1:55432/postgres?sslmode=disable'
go test ./...
```

The database roles belong to the whole Postgres server, not to one test's database. The tests of `uw_debug` and `uw_monitor` remove these roles again, and every start without their passwords takes away their login, so don't run the worker's tests against the same Postgres at the same time.

Use `127.0.0.1`, not `localhost`: on Windows, `localhost` tries IPv6 first and adds about a second per connection. Without `TEST_DATABASE_URL` the database tests fail with these instructions.
