# Uncharted Waters

Shared market prices for the Uncharted Waters game. Alliance members upload screenshots and screen recordings of the in-game markets; OCR turns them into structured price data (city, goods, price, price %, weight, stock), so prices no longer have to be copied by hand.

## Repository layout

| Folder      | What it is                                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------- |
| `api/`      | The HTTP API contract (`openapi.yaml`), and the JSON Schema of the result document the worker hands to the database (`result-document.schema.json`). |
| `rules/`    | Shared game data (`rules.json`: cities, goods, weights, base prices, plausibility limits) and its JSON Schema. Read by the server and the worker. |
| `server/`   | Go API server: uploads, capability tokens, observations, prices, routes. Owns the database schema. Serves the built web app on the same origin. |
| `worker/`   | Python OCR worker: takes uploads from the queue, extracts readings, writes them to Postgres. See [`worker/README.md`](worker/README.md). |
| `frontend/` | Web app (React, Vite), served by the Go server. The shell with placeholder pages so far. See [`frontend/README.md`](frontend/README.md). |
| `deploy/`   | Deployment files used by `compose.yaml` (the `Caddyfile` and Caddy's start script), and the end-to-end smoke test (`smoke_test.py`). Also what the MCP connections to the database need (`mcp/`, `debug_tunnel.py`), and observability with Grafana Cloud. See [`deploy/grafana/README.md`](deploy/grafana/README.md). |
| `docs/`     | Notes for working on the repository.                                                           |

## Architecture

```
browser ──HTTPS──▶ caddy ──▶ server (Go) ──▶ postgres ◀── worker (Python) × WORKER_COUNT
                                  │                          ▲
                                  └──── media folder ────────┘
                                        (rw)        (ro)

only with observability:
logs of all four, ──▶ Docker ──▶ docker-proxy ──▶ alloy ──HTTPS──▶ Grafana Cloud
use per container               (read-only)       ▲ ▲ ▲
                                                  │ │ └── CPU, memory, disk of the host
                                                  │ └──── traces and metrics of the server and the workers
                                                  └────── statistics of postgres
```

- One Docker Compose file runs `caddy` (TLS), `server`, `worker` and `postgres` on a single VPS.
- Uploaded files are stored in a folder on the host. Postgres is the source of truth: the folder may hold extra files, never missing ones.
- Postgres is also the job queue (`SELECT … FOR UPDATE SKIP LOCKED` plus `LISTEN/NOTIFY`). The server inserts the observation and its job in one transaction; the worker writes its readings, marks the observation done and removes the job in one transaction.
- The workers connect as their own database role (`uw_worker`, created by the server) that may only execute the four queue functions `claim_job`, `extend_job`, `complete_job` and `fail_job`. `complete_job` validates the worker's result document against `api/result-document.schema.json` before storing it.
- With observability switched on, two more containers run. `alloy` (Grafana Alloy) reads the containers' logs, removes personal data and sends them to Grafana Cloud, together with metrics of the host, the containers and Postgres. The server sends it its own metrics and a trace of every API request. The workers send their metrics too, and add their part to the trace of an upload. `docker-proxy` is the only container with Docker's socket and lets `alloy` read from Docker, nothing else. The app doesn't depend on either. The workers, Postgres and `docker-proxy` have no route to the internet.
- `alloy` reads Postgres's statistics as the role `uw_monitor`, which can't see the app's data, if `MONITOR_DB_PASSWORD` is set.
- For debugging there is a read-only role, `uw_debug`, if `DEBUG_DB_PASSWORD` is set. See "Looking into the database".
- Prices are computed when they are read, from the readings of the current price cycle.
- The web app is static files on the same origin as the API: the server image builds it (`npm run build` in a Node stage) and the server serves it at `/`, with the API under `/api/v1`. Any other path without a file, except the health check at `/healthz`, gets the app's `index.html`, so links like `/uploads` load and reload; a missing file under `/assets/` is a 404. See "Web app" in [`server/README.md`](server/README.md).

## Running it

On a host with Docker Engine 27.0.1 or newer (Docker Desktop 4.32 or newer), with DNS for your domain pointing to it and ports 80 and 443 open:

```sh
cp .env.example .env     # fill in DOMAIN, POSTGRES_PASSWORD, MEMBER_TOKEN_KEY, WORKER_DB_PASSWORD
mkdir -p media           # uploaded files; on Linux: sudo chown 65532:65532 media
docker compose up -d --build
# then open https://<DOMAIN>/ and start an alliance there
```

`compose.yaml` runs `caddy` (HTTPS with automatic certificates, the only service with published ports), `server`, `worker` (`WORKER_COUNT` replicas, default 1) and `postgres`. `.env` holds the settings and secrets and is git-ignored. Uploaded files go to `./media` on the host, which the server mounts read-write and the workers read-only; both run as UID/GID 65532. For a local try-out, `DOMAIN=localhost` gets a certificate from Caddy's local CA (`curl -k`).

**It runs over IPv4, IPv6 or both.** Give the domain an `A` record for IPv4 and an `AAAA` record for IPv6, but only for what the host can be reached over. Caddy's and the collector's networks to the outside have IPv6, so on a host with only IPv6, Caddy can get its certificate and the collector can reach Grafana Cloud. Caddy sees each client's own address over both. The other networks are internal and have no IPv6. Before version 27.0.1, Docker doesn't choose IPv6 addresses for these networks by itself, and `docker compose up` stops with `could not find an available, non-overlapping IPv6 address pool`.

Two things to check on a Linux host:

- **IPv6 may be unused, but not removed from the kernel** (`ipv6.disable=1` at boot). Docker may then be unable to create the networks. Switching it off with `sysctl` is fine.
- **Docker makes the host forward IPv6.** The kernel then ignores router advertisements, unless `net.ipv6.conf.<interface>.accept_ra` is `2`. If the host gets its IPv6 route from them, and the kernel handles them, set this before Docker runs. Otherwise the host can lose its IPv6 connection after a while. A route from a fixed configuration isn't affected, and systemd-networkd handles the advertisements itself.

**Each worker has a low CPU weight** (`cpu_shares` in `compose.yaml`). One worker keeps about one core busy, so with as many workers as cores, the server would have to share every core with one. That matters for the route search, which stops adding sailings after one second: members could get shorter routes than they asked for. With the low weight, the workers give way whenever another container needs the CPU. It isn't a limit: when nothing else needs the CPU, they use all of it, and the queue empties as fast as without the weight.

End-to-end smoke test of a running stack (creates a throwaway alliance, uploads a tracked screenshot, waits until it's processed, checks its prices and that `/healthz` says everything is up; with `--video`, the same for a screen recording):

```sh
python deploy/smoke_test.py https://<DOMAIN>
python deploy/smoke_test.py https://localhost --insecure   # with DOMAIN=localhost
# with a recording generated from the tracked screenshots (needs the worker's Python environment)
python worker/tests/videos.py recording.mp4 worker/tests/imgs/Screenshot_20250403-212831.png worker/tests/imgs/Screenshot_20250403-212847.png
python deploy/smoke_test.py https://localhost --insecure --video recording.mp4
# on the stack's own host: also check the log limits, the workers' log format, and Caddy's logs for personal data and tokens
python deploy/smoke_test.py https://localhost --insecure --logs
# on a Linux host: also check that clients over IPv4 and IPv6 are seen with their own address. The host gets
# these addresses first. They are reserved for documentation, and gone after a restart (or with `del` for `add`)
addresses="192.0.2.1 2001:db8:1::1 2001:db8:1::2 2001:db8:2::1"
for address in $addresses; do sudo ip address add "$address" dev lo; done
python deploy/smoke_test.py https://localhost --insecure --logs --addresses $addresses
```

The check with `--addresses` creates alliances until the limit refuses more. After a few runs within an hour it fails, until the server is restarted.

With `--observability`, it also checks what is sent to Grafana Cloud, against a stand-in. See "Testing it" in [`deploy/grafana/README.md`](deploy/grafana/README.md).

**Updating from a version without query statistics restarts Postgres once.** `compose.yaml` now has Postgres load an extension that counts and times queries, for the Database dashboard, whether or not observability is on. The next `docker compose up -d` therefore creates its container anew. The data is in a volume and stays. For a few seconds, requests that need the database fail.

**Updating from a version without IPv6 needs new networks.** Docker can't change an existing network. Docker Compose before version 2.31 keeps the old one without a message, and clients over IPv6 then still all have the same address. So remove the containers and networks once, and create them anew:

```sh
docker compose --profile observability down   # without -v, which would delete the database
docker compose up -d --build
docker network inspect uncharted-waters_edge --format '{{.EnableIPv6}}'   # true
```

The database, the certificates, Caddy's full log and the uploaded files are in volumes and in `./media`, and stay. The app is down until the second command is done. The profile is named so that the collector's containers are removed too, even if observability has been switched off since. Docker's own logs of the old containers (`docker compose logs`) are deleted.

### Health

`https://<DOMAIN>/healthz` says whether the database and the workers are up, without a token: `{"database":"ok","workers":"ok"}`. It answers `503` when the database can't be reached. See "Health" in the [server README](server/README.md).

### Logs

`docker compose logs` shows the output of all containers. The server and the workers write one JSON object per line with the same field names; the workers' fields are described in the [worker README](worker/README.md), "Log format". Docker keeps at most 5 files of 10 MB per container and then deletes the oldest. It applies this limit only to new containers. After updating from a version without the limit, recreate the existing ones once (Postgres and Caddy keep their data, which is in volumes):

```sh
docker compose up -d --build --force-recreate
```

Caddy writes its log twice, both times without tokens:

- **Its output,** `docker compose logs caddy`, has no IP addresses, ports or headers. Addresses in error texts are replaced by `REMOVED`.
- **The full log** has them, for looking into abuse. It is in the volume `caddy_logs`, and only the operator can read it, on the host:

```sh
docker compose exec caddy tail -f /var/log/caddy/full.log                        # follow it
docker compose exec caddy cat /var/log/caddy/full.log                            # since the last rotation
docker compose exec caddy sh -c 'zcat /var/log/caddy/full-*.gz; cat /var/log/caddy/full.log'   # all of it
```

While Caddy runs, no entry in the full log gets older than 14 days. The file is rotated every day at midnight UTC and at 10 MB, and besides it at most 13 compressed files are kept, so on a busy site entries are deleted sooner. While Caddy is stopped, nothing is deleted; that happens at its next start. To delete the full log at once, for example when shutting the site down, remove the volume: `docker compose down`, then `docker volume rm uncharted-waters_caddy_logs`.

To search the logs in Grafana Cloud instead, see [`deploy/grafana/README.md`](deploy/grafana/README.md). It is off unless `.env` switches it on.

### Looking into the database

`.mcp.json` gives Claude Code, and other MCP clients that read this file, two read-only connections. Both use [DBHub](https://github.com/bytebase/dbhub), pinned to a version and run with `npx` (Node.js 22.5 or newer), and log in as the role `uw_debug`. Start the client in the repository's root folder, because DBHub looks for its configuration (`deploy/mcp/`) and `.env` there. DBHub reads the whole `.env`, so its process also holds the other secrets in it.

| Connection    | Database   | Port on `127.0.0.1` | Password in `.env`       | Opened by |
| ------------- | ---------- | ------------------- | ------------------------ | --------- |
| `uw-db-local` | local      | 55433               | `DEBUG_DB_PASSWORD`      | `compose.debug.yaml` |
| `uw-db-prod`  | production | 55434               | `PROD_DEBUG_DB_PASSWORD` | `deploy/debug_tunnel.py` |

**Local:** set `DEBUG_DB_PASSWORD` in `.env` (`openssl rand -hex 32`), then start the stack with the override. It adds a small container that passes connections on to Postgres. `compose.yaml` alone never opens a database port, but a plain `docker compose up -d` leaves that container running, so close the port with the second command.

```sh
docker compose -f compose.yaml -f compose.debug.yaml up -d --build
docker compose -f compose.yaml -f compose.debug.yaml rm --stop --force postgres-port   # close the port again
```

**Production:** set `DEBUG_DB_PASSWORD` in the `.env` of the production host and run `docker compose up -d` there. On your machine, put the same password into `PROD_DEBUG_DB_PASSWORD`, and into `PROD_SSH_HOST` how `ssh` reaches the host (`user@host`, or a name from `~/.ssh/config`). That user must be allowed to run `docker`. Then keep the tunnel open while you work:

```sh
python deploy/debug_tunnel.py   # Ctrl+C closes it
```

No port is published on the production host. The tunnel goes to the Postgres container's address in the internal network, which is looked up at each start. After Postgres was created again, restart the tunnel.

A connection whose password is empty shows as failed in the client, which is normal for `uw-db-prod` until there is a production host. After changing a password in `.env`, reconnect it (`/mcp` in Claude Code).

**What the role can do:**

- It can read every table, except the columns with secrets: `member_token_hash`, `member_token_enc` and `admin_token_hash` in `alliances`, and `token_hash` in `edit_tokens`. `SELECT *` on these two tables is therefore refused; name the columns instead.
- It sees the data of all alliances, including the names of uploaded files.
- It can't change data or call the queue functions. Its transactions are read-only and its statements stop after 30 seconds. A session can switch off these two settings. The role still can't touch the app's data then, but it could fill the disk with temporary tables or large objects, which Postgres allows every role.
- DBHub also refuses anything but reading statements, and returns at most 1,000 rows.

**Switching it off:** empty `DEBUG_DB_PASSWORD` and run `docker compose up -d`. The server then takes away the role's login. Connections that are already open stay open until they are closed.

## About Uncharted Waters

Uncharted Waters is a sea-trading game. You sail a ship between port cities across Europe, Africa, the Americas and Asia, buy goods in one port and sell them in another for a profit.

- Every city has a market with a Purchase tab and a Sell tab. Each good shows its price as an absolute value and as a percentage of its base price, plus its weight.
- Prices change constantly, and each city has goods it sells cheaply (see the table below). The profit comes from buying where a good is cheap and selling where its percentage is high. The prices are in range 85% to 110% of the base price.
- Your ship's cargo capacity limits how much weight you can carry, and market stock is limited: goods can sell out.
- The Products Info popup shows the current prices of goods across several cities at once, which helps plan a route.
- The list of goods and cities is fixed. Each city has a specialty good that is guaranteed to be sold at a low price (<= 90%).

| City           | Cheap Good |
| -------------- | ---------- |
| Stockholm      | Carpets    |
| Copenhagen     | Pearls     |
| Hamburg        | Porcelain  |
| Amsterdam      | Cloth      |
| London         | Firearms   |
| Nantes         | Alcohol    |
| Marseille      | Firearms   |
| Lisbon         | Medicine   |
| Seville        | Tobacco    |
| Venice         | Porcelain  |
| Istanbul       | Dye        |
| Nassau         | Tin        |
| Boston         | Leather    |
| Jamaica        | Tobacco    |
| Panama City    | Bananas    |
| Cayenne        | Dye        |
| Rio de Janeiro | Leather    |
| Buenos Aires   | Meat       |
| Las Palmas     | Fish       |
| St. George’s   | Diamonds   |
| Tunis          | Peanuts    |
| Alexandria     | Medicine   |
| Luanda         | Tin        |
| Cape Town      | Gold       |
| Mozambique     | Agate      |
| Kolkata        | Agate      |
| Calicut        | Diamonds   |
| Basrah         | Carpets    |
| Aden           | Pearls     |
| Ceylon         | Tea Leaves |
| Hangzhou       | Paper      |
| Quanzhou       | Cloth      |
| Manila         | Gold       |
| Edo            | Alcohol    |
| Brunei         | Fish       |
| Malacca        | Bananas    |
| Pinjarra       | Meat       |
| Darwin         | Tea Leaves |
| Santo Domingo  | Peanuts    |
| Athens         | Paper      |

