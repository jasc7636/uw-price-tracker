# Uncharted Waters

Shared market prices for the Uncharted Waters game. Alliance members upload screenshots and screen recordings of the in-game markets; OCR turns them into structured price data (city, goods, price, price %, weight, stock), so prices no longer have to be copied by hand.

## Repository layout

| Folder      | What it is                                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------- |
| `api/`      | The HTTP API contract (`openapi.yaml`), and the JSON Schema of the result document the worker hands to the database (`result-document.schema.json`). |
| `rules/`    | Shared game data (`rules.json`: cities, goods, weights, base prices, plausibility limits, and the game's languages with the labels and names the worker looks for) and its JSON Schema. Read by the server and the worker. |
| `server/`   | Go API server: uploads, capability tokens, observations, prices, routes. Owns the database schema. Serves the built web app on the same origin. |
| `worker/`   | Python OCR worker: takes uploads from the queue, extracts readings, writes them to Postgres. See [`worker/README.md`](worker/README.md). |
| `frontend/` | Web app (React, Vite), served by the Go server. The shell with placeholder pages so far. See [`frontend/README.md`](frontend/README.md). |
| `deploy/`   | Deployment files used by `compose.yaml` (the `Caddyfile` and Caddy's start script), the template for a web hosting in front (`web-hosting/`), the end-to-end smoke test (`smoke_test.py`), the check that the images have no `.env` file (`check_images.py`), and the script that updates the VPS (`deploy.py`). Also what the MCP connections to the database need (`mcp/`, `debug_tunnel.py`), and observability with Grafana Cloud. See [`deploy/grafana/README.md`](deploy/grafana/README.md). |
| `docs/`     | Notes for working on the repository.                                                           |

## Architecture

```
browser ──HTTPS──▶ caddy ──▶ server (Go) ──▶ postgres ◀── worker (Python) × WORKER_COUNT
                                  │                          ▲
                                  └──── media folder ────────┘
                                        (rw)        (rw)

only with observability:
logs of all four, ──▶ Docker ──▶ docker-proxy ──▶ alloy ──HTTPS──▶ Grafana Cloud
use per container               (read-only)       ▲ ▲ ▲
                                                  │ │ └── CPU, memory, disk of the host
                                                  │ └──── traces and metrics of the server and the workers
                                                  └────── statistics of postgres
```

- Members reach `caddy` directly, or through a web hosting that has the public domain and forwards every request. See "Behind a web hosting".
- One Docker Compose file runs `caddy` (TLS), `server`, `worker` and `postgres` on a single VPS.
- Uploaded files are stored in a folder on the host. Postgres is the source of truth: the folder may hold extra files, never missing ones.
- While a worker reads a recording, it saves a small JPEG of each frame that a reading has a place in, next to the recording in the same folder. Only these pictures can be missing: if one can't be saved, the readings are stored all the same.
- Postgres is also the job queue (`SELECT … FOR UPDATE SKIP LOCKED` plus `LISTEN/NOTIFY`). The server inserts the observation and its job in one transaction; the worker writes its readings, marks the observation done and removes the job in one transaction.
- The workers connect as their own database role (`uw_worker`, created by the server) that may only execute the four queue functions `claim_job`, `extend_job`, `complete_job` and `fail_job`. `complete_job` validates the worker's result document against `api/result-document.schema.json` before storing it.
- With observability switched on, two more containers run. `alloy` (Grafana Alloy) reads the containers' logs, removes personal data and sends them to Grafana Cloud, together with metrics of the host, the containers and Postgres. The server sends it its own metrics and a trace of every API request. The workers send their metrics too, and add their part to the trace of an upload. `docker-proxy` is the only container with Docker's socket and lets `alloy` read from Docker, nothing else. The app doesn't depend on either. The workers, Postgres and `docker-proxy` have no route to the internet.
- `alloy` reads Postgres's statistics as the role `uw_monitor`, which can't see the app's data, if `MONITOR_DB_PASSWORD` is set.
- For debugging there is a read-only role, `uw_debug`, if `DEBUG_DB_PASSWORD` is set. See "Looking into the database".
- Prices are computed when they are read, from the readings of the current price cycle.
- The web app is static files on the same origin as the API: the server image builds it (`npm run build` in a Node stage) and the server serves it at `/`, with the API under `/api/v1`. Any other path without a file, except the health check at `/healthz`, gets the app's `index.html`, so links like `/uploads` load and reload; a missing file under `/assets/` is a 404. See "Web app" in [`server/README.md`](server/README.md).

## Running it

This builds and runs the app from the working folder. To run it on a VPS, which builds nothing, see "Setting up a VPS".

On a host with Docker Engine 27.0.1 or newer (Docker Desktop 4.32 or newer), with DNS for your domain pointing to it and ports 80 and 443 open:

```sh
cp .env.example .env     # fill in DOMAIN, POSTGRES_PASSWORD, MEMBER_TOKEN_KEY, WORKER_DB_PASSWORD
mkdir -p media           # uploaded files; on Linux: sudo chown 65532:65532 media
docker compose up -d --build
# then open https://<DOMAIN>/ and start an alliance there
```

`compose.yaml` runs `caddy` (HTTPS with automatic certificates, the only service with published ports), `server`, `worker` (`WORKER_COUNT` replicas, default 1) and `postgres`. `.env` holds the settings and secrets and is git-ignored. Uploaded files and the pictures of recordings' frames go to `./media` on the host, which the server and the workers mount read-write; both run as UID/GID 65532. For a local try-out, `DOMAIN=localhost` gets a certificate from Caddy's local CA (`curl -k`).

**It runs over IPv4, IPv6 or both.** Give the domain an `A` record for IPv4 and an `AAAA` record for IPv6, but only for what the host can be reached over. Caddy's and the collector's networks to the outside have IPv6, so on a host with only IPv6, Caddy can get its certificate and the collector can reach Grafana Cloud. Caddy sees each client's own address over both. The other networks are internal and have no IPv6. Before version 27.0.1, Docker doesn't choose IPv6 addresses for these networks by itself, and `docker compose up` stops with `could not find an available, non-overlapping IPv6 address pool`.

Two things to check on a Linux host:

- **IPv6 may be unused, but not removed from the kernel** (`ipv6.disable=1` at boot). Docker may then be unable to create the networks. Switching it off with `sysctl` is fine.
- **Docker makes the host forward IPv6.** The kernel then ignores router advertisements, unless `net.ipv6.conf.<interface>.accept_ra` is `2`. If the host gets its IPv6 route from them, and the kernel handles them, set this before Docker runs. Otherwise the host can lose its IPv6 connection after a while. A route from a fixed configuration isn't affected, and systemd-networkd handles the advertisements itself.

**A web hosting can be in front**, for example when the host has only IPv6 and members don't. See "Behind a web hosting".

**Each worker has a low CPU weight** (`cpu_shares` in `compose.yaml`). One worker keeps about one core busy, so with as many workers as cores, the server would have to share every core with one. That matters for the route search, which stops adding sailings after 1.5 seconds: members could get shorter routes than they asked for. With the low weight, the workers give way whenever another container needs the CPU. It isn't a limit: when nothing else needs the CPU, they use all of it, and the queue empties as fast as without the weight.

End-to-end smoke test of a running stack (creates a throwaway alliance, uploads a tracked screenshot, waits until it's processed, checks its language and prices, that the web app loads and that `/healthz` says everything is up; with `--video`, the same for a screen recording):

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

With `--web-hosting`, it checks a stack behind an Apache that stands in for the web hosting, with the template of the `.htaccess`. The same `.env` then also needs `VPS_DOMAIN=vps.internal`, a `WEB_HOSTING_SECRET`, and `UPLOAD_CHUNK_BYTES=1000000`, so that the generated recording is sent in several chunks. Both commands need the same Compose files:

```sh
export COMPOSE_FILE=compose.yaml:compose.web-hosting.yaml   # on Windows with ; instead of :
docker compose up -d --build --wait
python deploy/smoke_test.py https://localhost --insecure --video recording.mp4 --logs --web-hosting
```

That each client is seen with its own address, and that faked ones change nothing, is only checked with `--addresses` too.

To check the real web hosting, run the smoke test against the public domain, without these options.

With `--observability`, it also checks what is sent to Grafana Cloud, against a stand-in. See "Testing it" in [`deploy/grafana/README.md`](deploy/grafana/README.md).

**Updating from a version without query statistics restarts Postgres once.** `compose.yaml` now has Postgres load an extension that counts and times queries, for the Database dashboard, whether or not observability is on. The next `docker compose up -d` therefore creates its container anew. The data is in a volume and stays. For a few seconds, requests that need the database fail.

**Updating from a version without IPv6 needs new networks.** Docker can't change an existing network. Docker Compose before version 2.31 keeps the old one without a message, and clients over IPv6 then still all have the same address. So remove the containers and networks once, and create them anew:

```sh
docker compose --profile observability down   # without -v, which would delete the database
docker compose up -d --build
docker network inspect uncharted-waters_edge --format '{{.EnableIPv6}}'   # true
```

The database, the certificates, Caddy's full log and the uploaded files are in volumes and in `./media`, and stay. The app is down until the second command is done. The profile is named so that the collector's containers are removed too, even if observability has been switched off since. Docker's own logs of the old containers (`docker compose logs`) are deleted.

### Images

The app has two images of its own, both public on Docker Hub:

| Image                   | What is in it                 |
| ----------------------- | ----------------------------- |
| `jakobschmid/uw-server` | The server, with the web app  |
| `jakobschmid/uw-worker` | The OCR worker, with its models |

**CI makes them** (`.github/workflows/ci.yml`). It builds both once, checks that no `.env` file is in them, and runs its smoke tests with them. For a commit on `main`, when all other jobs have passed, it uploads these same images, without building them again. Their tag is the full hash of the commit. There is no `latest`. When several commits are pushed together, only the last one gets images.

**Which version Compose uses** is the setting `UW_VERSION`. Without it, the tag is `local`, which is only for images built on this computer. `docker compose up -d --build` builds and starts them, and needs no account. On the VPS, `deploy/deploy.py` sets the version (see "Updating the VPS"). To run a version from Docker Hub elsewhere, without a login, take the deployment files of the same commit:

```sh
git checkout <commit>
export UW_VERSION=<commit>   # the full hash; or set it in .env
docker compose pull server worker
docker compose up -d --no-build
```

While `UW_VERSION` is set, don't use the commands with `--build` elsewhere in this README. They would build the images here and give them the commit's tag.

**What GitHub needs** for the upload, under "Secrets and variables", "Actions":

| Name                 | Kind     | What it is |
| -------------------- | -------- | ---------- |
| `DOCKERHUB_USERNAME` | Variable | The Docker Hub account that the images belong to |
| `DOCKERHUB_TOKEN`    | Secret   | An access token of this account that may read and write |

The two repositories on Docker Hub must exist and be public. Only the job that uploads gets the token, and it doesn't run for pull requests. They pass without it, also from forks. If the upload fails, for example because the token has expired, run the failed job again within 7 days. After that, GitHub has deleted the images, and all jobs must run again.

To use another account, change the names in `compose.yaml` and in `ci.yml` too.

### Setting up a VPS

The VPS needs Linux on an amd64 processor, because CI builds the images only for that. It needs neither the repository nor a login for GitHub or Docker Hub.

1. **IPv6:** check the two points about a Linux host under "Running it" before Docker runs. A VPS with only IPv6 can otherwise lose its connection, and SSH with it.
2. **Docker:** install Docker Engine 27.0.1 or newer with the Compose plugin, [from Docker's own packages](https://docs.docker.com/engine/install/). Have it start at boot (`sudo systemctl enable --now docker`), so that the app comes back after a restart.
3. **SSH:** log in with a key and not a password, as a user who may run `docker` (`sudo usermod -aG docker <user>`, then log in again). This group gives the user the same power as root. On your computer, set `PROD_SSH_HOST` in the repository's `.env` to `user@host`, or to a name from `~/.ssh/config`. Connect once with `ssh`, to confirm the host's key. If your key has a passphrase, load it into `ssh-agent`, or the script asks for it.
4. **Firewall:** let in TCP port 22 for SSH, TCP ports 80 and 443, and UDP port 443 for HTTP/3. With IPv6, also let in ICMPv6, which IPv6 needs to work. Going out, the VPS must reach Docker Hub and Let's Encrypt, and Grafana Cloud with observability. Only Caddy publishes ports. Don't rely on `ufw` to close a port that a container publishes: Docker's own rules come first.
5. **DNS:** give the domain its records, as described under "Running it". With a web hosting in front, give the VPS a host name of its own instead (step 1 under "Behind a web hosting").
6. **The folder,** with the media folder and its owner. It is always `uncharted-waters` in the home folder of the SSH user. On the VPS:

   ```sh
   mkdir -p ~/uncharted-waters/media
   sudo chown 65532:65532 ~/uncharted-waters/media
   ```

7. **`.env`:** copy the example from your computer, and fill it in on the VPS, with passwords and keys of its own. With a web hosting in front, also set `VPS_DOMAIN` and `WEB_HOSTING_SECRET`. Leave `UW_VERSION` out. The settings that are only for a developer's machine stay empty.

   ```sh
   scp .env.example <user>@<host>:uncharted-waters/.env                   # on your computer; an IPv6 address goes in [ ]
   chmod 600 ~/uncharted-waters/.env && nano ~/uncharted-waters/.env      # on the VPS
   ```

   Keep a copy of `MEMBER_TOKEN_KEY` and the passwords in a safe place. Without the key, the stored member links can't be read any more.
8. **The first installation** is the same command as an update. With a web hosting in front, set that up first ("On the web hosting"), because the script checks the app through it:

   ```sh
   python deploy/deploy.py
   ```

   Then check it with the smoke test: `python deploy/smoke_test.py https://<DOMAIN>`.

To change a setting later, edit `~/uncharted-waters/.env` on the VPS and run `docker compose up -d` in that folder. It keeps the installed version.

### Updating the VPS

On your computer, in a clone of this repository:

```sh
python deploy/deploy.py            # the latest commit of main on GitHub
python deploy/deploy.py <commit>   # another version, also an earlier one
```

The script checks that both images of the version are on Docker Hub, and downloads them on the VPS. Then it replaces `compose.yaml` and `deploy/` in `~/uncharted-waters` with those of that version, from Git and not from your working folder, and restarts what has changed. Until then, an error changes nothing. Don't keep files of your own in `deploy/` on the VPS.

At the end it waits up to 5 minutes for `https://<DOMAIN>/healthz`, and says whether the app is up. If it isn't, it exits with an error and shows how to see the logs and how to go back. A worker that doesn't start isn't noticed at once: see "Health" in the [server README](server/README.md).

- **What stays:** `.env`, the database, the uploaded files, and Caddy's certificates and full log. The script never changes `.env`.
- **The installed version** is in `compose.yaml` on the VPS, as the default of `UW_VERSION`. All Compose commands there use it. If `UW_VERSION` is set in `.env` there, the script stops.
- **Going back doesn't undo database migrations.** The earlier version then runs with the newer database. If it can't, the way out is a newer version with a fix, or a backup of the database from before the update. The script makes no backup.
- **Old images stay on the VPS** and take up disk space. `docker image prune --all` there deletes every image that no container uses. A version whose images were deleted is downloaded again when you go back to it.

### Behind a web hosting

Members can reach the app through a web hosting that has the public domain and forwards every request to the VPS. That way a VPS with only an IPv6 address can also be reached over IPv4:

```
browser ──HTTPS──▶ web hosting (Apache) ──HTTPS──▶ caddy on the VPS ──▶ server
         DOMAIN                         VPS_DOMAIN
```

The web hosting adds two headers to every request: a secret that only it and the VPS know, and the client's address. Caddy answers everything without the right secret with `403`, also the health check. It takes the client's address from the web hosting only together with the secret, and passes neither header on. Links still have the public domain.

**What the web hosting needs:** Apache 2.4 with `.htaccess` files, which may use mod_rewrite, mod_headers, mod_proxy with mod_proxy_http, and mod_ssl to forward to other hosts over HTTPS (and over IPv6, if the VPS has nothing else). It must allow this use, and requests of a little over 80 MB: the web app sends files of up to 80 MB whole, and larger ones in chunks of `UPLOAD_CHUNK_BYTES`. PHP isn't needed.

**On the VPS:**

1. Give the VPS a host name of its own, for example `vps.example.org`, with an `AAAA` record (and an `A` record if it has IPv4). Ports 80 and 443 must be open.
2. In `.env`, set `DOMAIN` to the public domain, `VPS_DOMAIN` to the VPS's own name, and `WEB_HOSTING_SECRET` to the output of `openssl rand -hex 32`.
3. Run `docker compose up -d`. On a new VPS, set up the web hosting first and then install the app ("Setting up a VPS"). Caddy gets a certificate for `VPS_DOMAIN` and renews it by itself, also with a secret set. `https://<VPS_DOMAIN>/healthz` now answers `403`.

**On the web hosting:**

1. Point the public domain to an empty folder. Its DNS records, `A` and `AAAA`, point to the web hosting.
2. Switch on a certificate for the public domain that renews by itself, such as one from Let's Encrypt. The `.htaccess` leaves the paths of certificate checks, `/.well-known/acme-challenge/` and `/.well-known/pki-validation/`, to the web hosting. Check before the first certificate runs out that it was renewed.
3. Set the retention of the access logs as short as possible, for example 7 days. They have the clients' addresses and, when an image, a video or the picture of a frame is loaded, the member's token, which is part of that address.
4. Copy the template, replace its two placeholders with `VPS_DOMAIN` and `WEB_HOSTING_SECRET`, and upload the copy into the folder of the public domain. Git ignores files with the name `.htaccess`. The template itself stays as it is.

```sh
cp deploy/web-hosting/htaccess.template .htaccess
```

Then `https://<DOMAIN>/healthz` answers as described in "Health". If it answers `403` with an empty page, that is Caddy, and the secrets differ. If it is an error page of the web hosting, also with `403`, a module is missing, or it can't reach the VPS.

To replace the secret, change it in both places. Until both have the new one, members get `403`.

**Switching to direct access** takes only DNS and `.env`. The VPS then needs an IPv4 address, or members without IPv6 can't reach it:

1. Point the DNS records of `DOMAIN` to the VPS: `A` for IPv4, `AAAA` for IPv6, and only for what it has. Wait until the old records have expired.
2. In `.env`, empty `VPS_DOMAIN` and `WEB_HOSTING_SECRET`.
3. Run `docker compose up -d`. Caddy gets a certificate for `DOMAIN`, and takes requests from anyone. Links stay the same.

To go back, fill in both settings again, run the command, and point DNS to the web hosting.

**Known limitation: the web hosting doesn't check the VPS's certificate.** The connection between the two is encrypted, but someone who can redirect the traffic between them could pass as the VPS, and read the members' tokens and the secret. A web hosting's customers usually can't switch the check on in an `.htaccess`, and a valid certificate on the VPS doesn't help. Direct access doesn't have this limitation.

Another one: Apache itself answers `404` to a path with an encoded slash (`%2F`). The app has no such paths. In a query it is fine.

### Health

`https://<DOMAIN>/healthz` says whether the database and the workers are up, without a token: `{"database":"ok","workers":"ok"}`. It answers `503` when the database can't be reached. See "Health" in the [server README](server/README.md).

### Logs

`docker compose logs` shows the output of all containers. The server and the workers write one JSON object per line with the same field names; the workers' fields are described in the [worker README](worker/README.md), "Log format". Docker keeps at most 5 files of 10 MB per container and then deletes the oldest. It applies this limit only to new containers. After updating from a version without the limit, recreate the existing ones once (Postgres and Caddy keep their data, which is in volumes):

```sh
docker compose up -d --build --force-recreate
```

Caddy writes its log twice, both times without tokens and without the web hosting's secret:

- **Its output,** `docker compose logs caddy`, has no IP addresses, ports or headers. Addresses in error texts are replaced by `REMOVED`.
- **The full log** has them, for looking into abuse. `client_ip` is the client. `remote_ip` in `request` is who connected to Caddy: the same address, or the web hosting if there is one. Behind a web hosting, Caddy's own messages about a request have the client only in its header `X-Forwarded-For`. The log is in the volume `caddy_logs`, and only the operator can read it, on the host:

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
- Prices change constantly, and each city has goods it sells cheaply (see the table below). The profit comes from buying where a good is cheap and selling where its percentage is high. The prices are in range 84% to 110% of the base price.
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

