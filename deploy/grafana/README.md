# Observability with Grafana Cloud

A collector (Grafana Alloy) reads the logs of the server, the workers, Postgres and Caddy and sends them to Grafana Cloud, without personal data. It also sends metrics of the host, the containers, Postgres, the server and the workers, and a trace of every API request, which it gets from the server. The trace of an upload also has the work of the OCR worker. It is off by default: without the settings below, nothing here runs, and the stack needs no Grafana account.

| File                     | What it is |
| ------------------------ | ---------- |
| `config.alloy`           | The collector's configuration: what is read, what is removed, where it goes |
| `start-alloy.sh`         | Starts the collector, or stops with a message when a setting is missing |
| `docker-proxy.Caddyfile` | The Docker proxy, which lets the collector read from Docker and nothing else |
| `container-metrics.txt`  | The template of the page on which the Docker proxy shows what each container uses |
| `dashboards/`            | The dashboards, to be imported by hand |
| `uw-alerts.yaml`         | All alert rules, to be imported by hand |
| `uw-alerts.test.yaml`    | The tests of the alert rules |
| `smoke-receiver.yaml`, `smoke-prometheus.yaml` | The stand-in for Grafana Cloud in the smoke test |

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
   MONITOR_DB_PASSWORD=…                # openssl rand -hex 32
   ```

4. Run `docker compose up -d`. It starts two more containers, `alloy` and `docker-proxy`, and creates the server and the workers anew, which now send their traces and metrics to `alloy`. After an update from a version without query statistics, it also restarts Postgres once.

`MONITOR_DB_PASSWORD` is for the metrics of the database. Without it, only those are missing, and `docker compose logs alloy` says so.

If a credential is missing, `alloy` stops and says which one in `docker compose logs alloy`. Docker then tries again, at least once a minute. The rest of the stack runs normally.

The first time, the collector also sends what Docker still has of the last 6 days. Grafana Cloud refuses lines older than a week.

Set `COMPOSE_PROFILES` in `.env` or as an environment variable. With `docker compose --profile observability` instead, the server and the workers don't get the collector's address and record no traces or metrics.

**Switching it off:** remove `COMPOSE_PROFILES` from `.env`. That alone doesn't stop containers that are already running, so remove them. The second command creates the server and the workers anew, without the collector's address:

```sh
docker compose --profile observability rm --stop --force alloy docker-proxy
docker compose up -d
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

## Finding traces

In *Explore*, choose the stack's `…-traces` data source. Every API request is a trace, named after its method and route pattern, with a span for each database query. What a span contains is in the [server README](../../server/README.md), "Traces".

**The trace of an upload** goes on in the worker: the wait in the queue, each attempt at the job with the stages of the OCR, and the saved result. An upload of several files is one trace with several jobs. These spans are described in the [worker README](../../worker/README.md), "Traces".

```traceql
{resource.service.name="server" && resource.deployment.environment.name="local"}
{name="GET /api/v1/routes" && duration > 1s}
{span.http.response.status_code >= 500}
{span.observation_id="01MAQDRSJHT523PD3MCY6N3QS0"}
{span.outcome="internal_error"}
```

**From a log line to its trace:** each line that the server writes within a request, or a worker within a job, has the trace's ID, both in the line and as the field `trace_id`. Grafana shows a link to the trace next to that field if the `…-logs` data source has a *derived field* for it.

**From a trace to its log lines:** the button *Logs for this span* appears if the `…-traces` data source has *Trace to logs* set up, with the tag `service.name` as `service_name` and *Filter by trace ID* on. By hand, it is this query:

```logql
{service_name=~"server|worker"} | trace_id="4bf92f3577b34da6a3ce929d0e0e4736"
```

Grafana's documentation doesn't say whether a new stack's data sources have both links already. If they don't, and can't be edited, create a copy of the data source with them.

## Dashboards

| File        | Dashboard           | What it shows |
| ----------- | ------------------- | ------------- |
| `overview.json` | Overview | Whether everything is fine: firing alerts, the state of each part, requests and failures, the queue, uploads today and free disk space. Its links open the other four. |
| `host.json` | Host and containers | CPU, memory and disk of the host, and the size of the uploaded files. CPU, memory, network, start time and restarts per container. |
| `server.json` | Server | Requests, failures and durations per API operation. Uploaded files by outcome and size, and refused requests. The server's database connections and Go runtime. |
| `worker.json` | Worker and queue | How long the queue is and whether it moves, and how many workers run. Jobs by outcome, attempt and duration. The OCR's time per stage, confidence and fallback reads. |
| `database.json` | Database | Whether Postgres can be reached, its connections, transactions, cache hits, locks and deadlocks. The queries that took the most time, and the slowest on average. Size and vacuum per table. |

**Importing one:** in Grafana, open *Dashboards → New → Import* and upload the file. At the top of the dashboard, *Data source* has to be the stack's `…-prom`, and *Environment* switches between `local` and `production`. The Server dashboard also has *Traces* and *Logs*, for its links: the stack's `…-traces` and `…-logs`. The Worker and queue dashboard has *Traces*. New data takes about five minutes to show up everywhere.

Import all five: the links of the Overview only work for dashboards that are there. They take the environment and the time range along.

**From a panel to traces and logs:** in the Server dashboard, click a line of a panel in the row *Requests*. The menu opens the traces or the logs of that operation, or of that status, for the time range of the dashboard. In the Worker and queue dashboard, the panels in the row *Jobs* open the traces of jobs of that kind, or of that attempt, and the number of internal errors opens theirs.

**Small numbers are approximate.** Prometheus calculates increases from one value a minute and extends them to the edges of the time range, so 3 requests can show as 4. An operation's first request with a status it never had before isn't counted, but its first failure is. The same goes for jobs: a worker's first job after a start is counted, but doesn't show in its processing time.

**Changing one:**

1. Change it in Grafana and save it.
2. Open *Export* and download the JSON file. Leave *Share dashboard with another instance* off, because it would replace the data source.
3. Overwrite the file in `dashboards/` with it, and check the difference with `git diff`. The `uid` has to stay the same.
4. If it uses a new metric of the host, the containers or Postgres, add that to the allow-list in `config.alloy` (`prometheus.relabel "metrics"`). Otherwise it isn't sent, and the smoke test fails. The metrics of the server and the workers need no entry.

After a change to the file, for example by someone else, import it again. Grafana recognises the `uid`, warns that the dashboard exists and offers to overwrite it. The old version stays in its history.

**Rules for a query,** which the smoke test checks:

- It chooses the environment for every metric: `{deployment_environment_name="$environment"}`.
- All its metrics arrive in the smoke test, and it returns data there. Metrics that can't occur there are listed in `METRICS_NOT_IN_CI` in `deploy/smoke_test.py`, for alert rules too.

Metrics are collected once a minute. A query with `$__rate_interval` therefore needs *Min step* `1m`, or it can stay empty.

## Alerts

`uw-alerts.yaml` has all alert rules. They are visible in Grafana, in the Overview dashboard and under *Alerting*. Nothing is sent, once notifications are switched off as described below. Each has a severity, `warning` or `critical`, and a text that says what to check first.

| Environment | Fires when |
| ----------- | ---------- |
| each | a disk is over 80% full (warning), or over 90% (critical) |
| each | less than 10% of the memory is available for 10 minutes |
| each | a container starts more than 3 times in 15 minutes |
| each | more than 5% of the requests, and at least 5, fail within 5 minutes |
| each | more than 5% of the requests for prices, or for routes, take over 2 seconds, for 10 minutes |
| each | the oldest waiting job has waited for over 15 minutes |
| each | a job failed for an internal reason, or reached its third and last attempt, within the last hour |
| each | over 80% of the allowed database connections are in use |
| each | a transaction has been open for over 5 minutes |
| production | Postgres can't be reached for 2 minutes |
| production | the server or the collector has sent nothing for 5 minutes, or fewer workers send metrics than `WORKER_COUNT` says |
| production | the check from outside fails twice in a row, from every place |

**"Production data is missing" fires until production exists,** from the first import on, once for the collector and once for the server. That is expected. No other production alert fires without production, and none at all because the local stack is stopped.

While the database can't be reached, the number of workers there should be is unknown, so missing ones don't show then. The alert about Postgres fires instead.

**Switching notifications off,** once per Grafana stack and before the first import:

1. Open *Alerting → Notification configuration → Notification policies* and edit the default policy.
2. Choose the contact point `empty` and save. It is built in and sends nothing.

If `empty` isn't offered, add a child policy with the matcher `alertname =~ .+` and a mute timing from 00:00 to 24:00. Don't give a rule a contact point of its own: it would bypass the policies.

**Importing the rules:**

1. Open *Alerting → Alert rules → More → Import alert rules*. Some versions call it *Import to Grafana-managed rules*. If it starts with a step for notifications, skip that.
2. Choose *Prometheus YAML file*, `uw-alerts.yaml`, and the stack's `…-prom` data source.
3. **Turn *Pause imported alerting rules* off.** It is on at every import, and paused rules never fire.
4. Import. The rules are in a folder with the file's name, `uw-alerts.yaml`.

**Updating them:** change the file, not the rule in Grafana, and import it again in the same way, also with pausing off. Grafana warns that rules in the folder may be overwritten or removed. That is what is wanted: thanks to the fixed IDs, changed rules are updated, new ones added and missing ones deleted, and nothing exists twice.

- **Keep the file's name and its one group.** Under another name, the rules move to a new folder, and those that are no longer in the file stay in the old one. A group that is no longer in the file stays too. If either has to change, delete the folder first.
- **Keep the ID of a rule** (`__grafana_alert_rule_uid__`), also when its name or text changes.
- Test a change as described under "Testing it".

**Rules are evaluated once a minute, one minute behind.** A failed job is therefore visible after about two minutes. An alert disappears by itself when its cause is gone. *History* in the rule's details shows earlier ones.

**The check from outside** is set up in Grafana Cloud, once production exists: *Testing & synthetics → Synthetics*, an HTTP check of `https://<domain>/healthz`, every 5 minutes, from two places. It needs the custom label `deployment_environment_name` with the value `production`, or its alert never fires. Its results have the name `probe_success`. If they don't have the label there, which older accounts don't support, the rule has to ask for the check's `job` instead.

## Metrics

They have the same labels `deployment_environment_name` and `service_name` as the logs. The service is `host`, `postgres` for the database's metrics, or the name of the container's service in `compose.yaml`. Containers also have the label `container`, which tells several workers apart.

- **CPU, memory and disk activity of the host** are in the collector's own `/proc`, which isn't separate per container.
- **How full a disk is** the collector sees from its own mounts. `docker` is the disk with Docker's volumes, so also the database. `project` is the disk with this folder, so also `media/`. On most hosts both are the same disk. If `media/` is a disk of its own, it isn't measured.
- **Network traffic of the host** isn't measured, only that of each container. A container sees only its own interfaces, and not every Linux host lets Docker mount the file with the host's, `/proc/1/net/dev`.
- **What the containers use** comes from Docker's statistics. The Docker proxy shows them as a page in Prometheus's format.

**The database's metrics** are Postgres's own statistics. The collector reads them once a minute as the role `uw_monitor`, which can't see the app's data (see the [server README](../../server/README.md), "Monitoring role").

- **Reachable:** `pg_up` is 1 when the collector could log in, and 0 when it couldn't. When Postgres accepts connections but doesn't answer, `pg_up` is missing and `pg_scrape_up` is 0. Without `MONITOR_DB_PASSWORD`, both are missing.
- **Queries:** the 50 that took the most time since the statistics began, with calls and time, but without the collector's own and the very fastest. They survive a restart of Postgres. `pg_stat_statements_query_id` has their text, at most 1,000 characters, and shares the label `queryid` with the figures.
- **Not in the statistics:** statements like `CREATE`, `ALTER ROLE` and `VACUUM`, because their text would keep its values, such as passwords.
- **Connections, locks and open transactions** are only what there was at the moment of reading. A shorter wait between two readings doesn't show. While a transaction has locked a table completely, the figures of all tables are missing.

**The server's metrics** come from the server itself, which sends them to the collector. They are described in the [server README](../../server/README.md), "Metrics". The size of the uploaded files and the length of the queue are among them, because only the server can read them from the database.

**The workers' metrics** come from the workers, and are described in the [worker README](../../worker/README.md), "Metrics". They also have the label `service_instance_id`, which tells several workers apart: the ID of the worker's container. It changes when the container is created anew, so for about five minutes the old and the new one both count as running.

**No metric is left out for lack of privileges.** The usual way to container metrics, cAdvisor (which Alloy contains), isn't used: with Docker's current image store it needs containerd's socket, and whoever has that controls the host. With the older one it needs root's access to `/var/lib/docker`.

**On Docker Desktop,** "the host" is Docker's own Linux VM, not Windows or macOS: its CPU, memory and virtual disk. Only the disk `project` is the computer's own.

## What leaves the host

- **Server and workers:** every line. They contain no tokens and no member's IP address. From database errors in the workers' lines, the details are cut off.
- **Caddy:** only time, level, message, method, host, path without the query, status, size, duration and error text. Lines that can't be parsed and requests to `/healthz` are dropped.
- **Postgres:** everything except `DETAIL` lines, which can quote whole rows. If the collector can't join a message because it has very many lines, the rest of it is dropped too, because it could belong to a `DETAIL`. A statement that failed is sent as it was written: the app's own have placeholders instead of values, but one typed by hand, for example in `psql`, is sent with its values.
- **Metrics of the host and the containers:** only those in the allow-list in `config.alloy`. Their labels are the names of the environment, services, containers, disks, file systems and network interfaces, and the number and mode of a CPU core.
- **Metrics of the database:** only those in the same allow-list. Their labels are the names of the database, its tables and roles, the state and program name of connections and what they wait for, and the text of queries with placeholders instead of values, also of queries typed by hand. The text of running queries isn't sent.
- **Metrics of the server:** everything it measures. The labels are the method, route pattern and status of requests, the type of a problem, the outcome and kind of uploaded files, and the state of jobs, database connections and memory. Nothing about a single alliance, upload or client.
- **Metrics of the workers:** everything they measure. The labels are the ID of the worker's container, the kind of file, the outcome and attempt of jobs, the stage and engine of the OCR, and why something was read again. No texts or prices that were read.
- **Traces of requests:** the method, route pattern, status and duration of every API request, and the text of its database queries with placeholders instead of values. No URLs, headers, addresses or error texts.
- **Traces of jobs:** the IDs of the observation and the job, the attempt, the kind of file, the engine, the outcome, and how long each part took. No file names, no texts or prices that were read, and no error texts.
- **Nothing else:** the output of `docker compose run` isn't sent, nor that of other containers on the host. Alloy's own usage statistics are off.

All of it goes to the one address in `GRAFANA_CLOUD_OTLP_ENDPOINT`.

## Access to Docker

Whoever can use Docker's socket controls the host. So only `docker-proxy` has it. It publishes no port, is on a network with the collector only, and has no route to the internet. It allows these `GET` requests and answers `403` to everything else:

- `/containers/json` and, for one container, `/json`, `/logs` and `/stats`
- `/networks`, which Alloy needs to list containers
- `/events`, `/version`, `/info` and `/_ping`
- `/metrics`, which isn't Docker's: the page with the containers' metrics

**What it doesn't prevent:** a container's details include its environment variables. Someone who takes over the collector could read the passwords in them, but couldn't change or start anything in Docker.

The server and the workers reach the collector over the network `otlp`, which has no route to the internet. The collector accepts only traces and metrics there.

The collector is also in Postgres's network, `db`, to read the statistics.

The collector itself runs without root, privileged mode or extra capabilities. Neither `.env` nor the uploads are mounted into it.

## When Grafana Cloud can't be reached

The app doesn't notice. The collector keeps up to 16 MiB of logs in memory, which is about 20,000 lines, and as much of metrics. It tries again for up to an hour. Lines are missing in Grafana when

- they couldn't be sent for an hour, or
- the memory was full and Docker rotated a log file (every 10 MB) before the collector could go on reading.

Traces wait there too, for the same time. New ones are lost when that memory is full, or when the collector itself is down: the server doesn't send them again, and a worker only tries for 10 seconds. The metrics of the server and the workers then have a gap, but their counts go on from the right number, unless the server or the worker stops in the meantime.

`docker compose logs` still has the lines. After a restart, the collector continues where it had stopped reading: lines that were waiting in memory are lost, and the last few before that can arrive twice.

## Testing it

`compose.smoke.yaml` replaces Grafana Cloud with a stand-in that records what it receives. A Prometheus behind it names the metrics as Grafana Cloud does, answers the queries of the dashboards and evaluates the alert rules. CI runs the smoke test this way, besides the one without observability:

```sh
export COMPOSE_FILE=compose.yaml:compose.smoke.yaml COMPOSE_PROFILES=observability   # Windows: "compose.yaml;compose.smoke.yaml"
docker compose up -d --build --wait
python deploy/smoke_test.py https://localhost --insecure --logs --observability   # needs MONITOR_DB_PASSWORD in .env
docker compose rm --stop --force otlp-receiver prometheus alloy docker-proxy
unset COMPOSE_FILE COMPOSE_PROFILES
docker compose up -d   # starts the collector again if .env switches it on
```

For the alert rules, it checks that they can be evaluated and that what they ask for arrives, but not when they fire. That is in `uw-alerts.test.yaml`, which CI runs too. It needs no running stack, but `COMPOSE_FILE` as above:

```sh
docker compose run --rm --no-deps -v "$PWD/deploy/grafana:/rules:ro" --entrypoint promtool prometheus test rules /rules/uw-alerts.test.yaml
```

The smoke test writes a few test lines into the logs of Caddy and Postgres, and runs a slow query of its own. Lines that went to the stand-in aren't sent to Grafana Cloud later.

It also checks that there are fewer than 5,000 metric series, half of what the free plan allows. The stack with one worker has about 700, and up to 100 more once 50 different queries have run, and each further CPU core adds 8. Each API operation adds 16 for every status it answers with, and each further worker up to about 140.
