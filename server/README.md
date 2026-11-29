# Server

Go API server, implementing [`../api/openapi.yaml`](../api/openapi.yaml). Not started yet.

Responsibilities:

- HTTP API under `/api/v1`, and the built web app from `../frontend` under `/`.
- Capability tokens (member, admin, edit), rate limits, upload and queue limits.
- Upload checks from file headers only (size, type, image dimensions, video duration and resolution), `captured_at` from EXIF / video metadata / file name, media files in the host folder.
- Owns the Postgres schema and its migrations, including the queue functions the worker calls (`claim_job`, `complete_job`, `fail_job`).
- Price consensus, coverage and routes, computed when they are read.
