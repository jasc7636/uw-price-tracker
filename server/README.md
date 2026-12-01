# Server

Go API server, implementing [`../api/openapi.yaml`](../api/openapi.yaml) under `/api/v1`.

Responsibilities:

- HTTP API under `/api/v1`, and the built web app from `../frontend` under `/`.
- Capability tokens (member, admin, edit), rate limits, upload and queue limits.
- Upload checks from file headers only (size, type, image dimensions, video duration and resolution), `captured_at` from EXIF / video metadata / file name, media files in the host folder.
- Owns the Postgres schema and its migrations, including the queue functions the worker calls (`claim_job`, `complete_job`, `fail_job`).
- Price consensus, coverage and routes, computed when they are read.

Built so far: alliances (`POST /alliances`, `GET /alliances`) and token authentication. Every other operation answers `501` as a problem.

## Layout

| Package             | What it does |
| ------------------- | ------------ |
| `cmd/server`        | The binary: reads the configuration, starts the app, shuts down on SIGTERM. |
| `internal/app`      | Assembles the server: database pool, migrations, HTTP handler. Its tests are the Seam 1 tests. |
| `internal/api`      | Types, router and strict server interface generated from the contract. Don't edit `api.gen.go`; change the contract and run `go generate ./...`. |
| `internal/httpapi`  | Implements the strict server interface, plus authentication, problem+json errors and the access log. |
| `internal/access`   | Creates, stores and looks up capability tokens. |
| `internal/db`       | Migrations (embedded SQL files in `internal/db/migrations`), run at startup in one transaction. |
| `internal/dbtest`   | Throwaway Postgres databases for tests. |

## Access

- The token comes from `Authorization: Bearer <token>` or `?token=<token>`. Both present and different: `400`.
- Missing, unknown or rotated tokens all get the same `401`. A valid token whose role the operation doesn't allow gets `403`.
- The roles each operation allows are read from the contract: `security: []` means no token, otherwise `x-roles`.
- Admin tokens are stored as SHA-256 hashes only. Member tokens are stored as a SHA-256 hash (for lookup) and encrypted with AES-256-GCM under `MEMBER_TOKEN_KEY`, so the member link can be shown again.
- The `token` query parameter is never logged: the access log drops it, and requests are passed on without it. Headers aren't logged.

## Configuration

Environment variables:

| Variable           | Default | Meaning |
| ------------------ | ------- | ------- |
| `DOMAIN`           | required | Public host name; links point to `https://<DOMAIN>/#<token>`. |
| `MEMBER_TOKEN_KEY` | required | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts member tokens. |
| `DATABASE_URL`     | empty   | Postgres connection string. When empty, the libpq variables (`PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `PGSSLMODE`, …) are used; Compose sets those. |
| `LISTEN_ADDR`      | `:8080` | HTTP listen address. TLS is Caddy's job. |

For Compose, the variables go into `../.env`; see [`../.env.example`](../.env.example).

## Tests

The tests run the whole server in-process and send it HTTP requests (Seam 1). They need a real Postgres; each test creates its own database and drops it afterwards. Nothing is mocked.

```sh
docker run -d --rm --name uw-test-pg -p 55432:5432 -e POSTGRES_PASSWORD=test postgres:18.7-alpine
export TEST_DATABASE_URL='postgres://postgres:test@127.0.0.1:55432/postgres?sslmode=disable'
go test ./...
```

Use `127.0.0.1`, not `localhost`: on Windows, `localhost` tries IPv6 first and adds about a second per connection. Without `TEST_DATABASE_URL` the database tests fail with these instructions.
