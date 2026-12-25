# Observability with Grafana Cloud

A collector (Grafana Alloy) reads the logs of the server, the workers, Postgres and Caddy and sends them to Grafana Cloud, without personal data. It is off by default: without the settings below, nothing here runs, and the stack needs no Grafana account.

| File                     | What it is |
| ------------------------ | ---------- |
| `config.alloy`           | The collector's configuration: what is read, what is removed, where it goes |
| `start-alloy.sh`         | Starts the collector, or stops with a message when a setting is missing |
| `docker-proxy.Caddyfile` | The Docker proxy, which lets the collector read from Docker and nothing else |
| `smoke-receiver.yaml`    | The stand-in for Grafana Cloud in the smoke test |

## Switching it on

You need a Grafana Cloud stack, the free plan is enough, and an access token.

1. In the stack, open *Administration → Cloud access policies* and create a policy with only `metrics:write`, `logs:write` and `traces:write`. Add a token to it. It is shown only once.
2. In the Cloud Portal, open the stack's *OpenTelemetry* tile, then *Configure*. It shows the OTLP endpoint and the instance ID.
3. Fill in `.env`:

   ```sh
   COMPOSE_PROFILES=observability
   OBSERVABILITY_ENVIRONMENT=local      # production on the VPS
   GRAFANA_CLOUD_OTLP_ENDPOINT=https://otlp-gateway-….grafana.net/otlp
   GRAFANA_CLOUD_INSTANCE_ID=…
   GRAFANA_CLOUD_TOKEN=…
   ```

4. Run `docker compose up -d`. It starts two more containers, `alloy` and `docker-proxy`, and leaves the others alone.

If a credential is missing, `alloy` stops and says which one in `docker compose logs alloy`. Docker then tries again, at least once a minute. The rest of the stack runs normally.

The first time, the collector also sends what Docker still has of the last 6 days. Grafana Cloud refuses lines older than a week.

**Switching it off:** remove `COMPOSE_PROFILES` from `.env`. That alone doesn't stop containers that are already running, so remove them:

```sh
docker compose --profile observability rm --stop --force alloy docker-proxy
```

## Finding logs

In Grafana, open *Explore* and choose the stack's `…-logs` data source. Every line has three labels:

| Label       | Name in Grafana               | Values |
| ----------- | ----------------------------- | ------ |
| environment | `deployment_environment_name` | `OBSERVABILITY_ENVIRONMENT`, by default `local` |
| service     | `service_name`                | `server`, `worker`, `postgres`, `caddy` |
| level       | `detected_level`              | `debug`, `info`, `warn`, `error`, `fatal` |

The first two choose the lines and go in the braces. The level and everything within the line come after a `|`:

```logql
{service_name="server", deployment_environment_name="local"}
{service_name=~"server|worker"} | detected_level="error"
{service_name="worker"} | json | observation_id="01MAQDRSJHT523PD3MCY6N3QS0"
{service_name="caddy"} | json | status >= 500
```

- Lines of the server or a worker that aren't JSON come from a crash and count as `error`.
- Postgres writes a statement that failed on a line of its own, with the level `info`, right after the error.

## What leaves the host

- **Server and workers:** every line. They contain no tokens and no member's IP address. From database errors in the workers' lines, the details are cut off.
- **Caddy:** only time, level, message, method, host, path without the query, status, size, duration and error text. Lines that can't be parsed and requests to `/healthz` are dropped.
- **Postgres:** everything except `DETAIL` lines, which can quote whole rows. If the collector can't join a message because it has very many lines, the rest of it is dropped too, because it could belong to a `DETAIL`. A statement that failed is sent as it was written: the app's own have placeholders instead of values, but one typed by hand, for example in `psql`, is sent with its values.
- **Nothing else:** the output of `docker compose run` isn't sent, nor that of other containers on the host. Alloy's own usage statistics are off.

All of it goes to the one address in `GRAFANA_CLOUD_OTLP_ENDPOINT`.

## Access to Docker

Whoever can use Docker's socket controls the host. So only `docker-proxy` has it. It publishes no port, is on a network with the collector only, and has no route to the internet. It allows these `GET` requests and answers `403` to everything else:

- `/containers/json` and, for one container, `/json`, `/logs` and `/stats`
- `/networks`, which Alloy needs to list containers
- `/events`, `/version`, `/info` and `/_ping`

**What it doesn't prevent:** a container's details include its environment variables. Someone who takes over the collector could read the passwords in them, but couldn't change or start anything in Docker.

## When Grafana Cloud can't be reached

The app doesn't notice. The collector keeps up to 16 MiB in memory, which is about 20,000 lines, and tries again for up to an hour. Lines are missing in Grafana when

- they couldn't be sent for an hour, or
- the memory was full and Docker rotated a log file (every 10 MB) before the collector could go on reading.

`docker compose logs` still has them. After a restart, the collector continues where it had stopped reading: lines that were waiting in memory are lost, and the last few before that can arrive twice.

## Testing it

`compose.smoke.yaml` replaces Grafana Cloud with a stand-in that records what it receives. CI runs the smoke test this way, besides the one without observability:

```sh
export COMPOSE_FILE=compose.yaml:compose.smoke.yaml COMPOSE_PROFILES=observability   # Windows: "compose.yaml;compose.smoke.yaml"
docker compose up -d --build --wait
python deploy/smoke_test.py https://localhost --insecure --logs --observability
docker compose rm --stop --force otlp-receiver alloy docker-proxy
unset COMPOSE_FILE COMPOSE_PROFILES
docker compose up -d   # starts the collector again if .env switches it on
```

It writes a few test lines into the logs of Caddy and Postgres. Lines that went to the stand-in aren't sent to Grafana Cloud later.
