# 06 — Logs reach Grafana Cloud

**What to build:** With one setting, the logs of the server, the workers, Postgres and Caddy arrive in Grafana Cloud, without personal data. Without the setting, the stack runs exactly as before. CI proves both against a stand-in for Grafana Cloud. This is the base for all later tickets. See the spec, `.scratch/observability/spec.md`, sections "Overall shape", "Failure behaviour", "Privacy rules", "Logs" and "Access to Docker and the host".

**Blocked by:** 02 — Log limits and Caddy's two logs

**Status:** ready-for-human

- [x] One setting in the environment file starts the collector and the Docker proxy. The example file lists the new settings. Without them, no new container runs and nothing else changes.
- [x] Switched on without credentials, the collector stops with a clear message, and the rest of the stack runs.
- [x] Every log line carries the labels environment, service and level. The environment is `local` unless set otherwise.
- [x] All data leaves through one OTLP endpoint, which a setting can redirect.
- [x] **Docker proxy:** only it mounts the Docker socket. It publishes no port, and only the collector reaches it. It allows the listed `GET` requests by path, and answers 403 to everything else.
- [x] **Collector:** no privileged mode, no extra capabilities, a memory limit, and a bounded buffer while Grafana Cloud can't be reached.
- [x] The workers and Postgres still have no route to the internet.
- [x] Caddy's lines are reduced to the allow-list, and lines that can't be parsed are dropped. Postgres's `DETAIL` lines and Caddy's lines about `/healthz` are dropped.
- [x] A new CI run of the Compose smoke test with observability on, against a stand-in receiver, checks that:
  - logs of all four services arrive
  - nothing received contains the run's token, the client's IP address or the test's browser name
  - the Docker proxy answers 403 to creating a container, running a command in one and exporting its files
  - an upload is still processed while the receiver is stopped
- [x] The smoke test without observability stays.
- [x] A README next to the Grafana files says how to switch it on. The main README's architecture section shows the new containers.
- [ ] By hand, once 01 is done: the logs are searchable in Grafana Cloud.

## Comments

Everything is built and tested except the last box. The steps for it are in `deploy/grafana/README.md`: "Switching it on", then "Finding logs".

**The switch** is `COMPOSE_PROFILES=observability`. The other settings are `OBSERVABILITY_ENVIRONMENT` and the three `GRAFANA_CLOUD_…` names from ticket 01. Without the profile, Compose resolves to the same configuration as before this ticket.

**Labels:** they are sent under OpenTelemetry's names. A local Loki 3.7.9 shows them as `deployment_environment_name`, `service_name` and `detected_level`. The first two are index labels. The level is structured metadata, so it is filtered after a `|`.

**Docker proxy:** it is the Caddy image the stack already uses, with a list of allowed paths, so no further image gets the Docker socket. **One path more than in the spec:** `GET /networks`, because Alloy lists the networks whenever it lists containers. The spec is updated.

**Without credentials,** the collector exits with the message, and Docker starts it again at least once a minute, because the restart policy has to be `unless-stopped` for the collector to come back after a reboot.

**Decided beyond the ticket:**

- Output of `docker compose run` isn't sent, because the worker's command-line tool prints OCR texts.
- Lines older than 6 days aren't sent, because Loki refuses lines older than a week by default.
- Lines of the server and the workers that aren't JSON get the level `error`: they come from a crash.
- `DETAIL` is also cut out of the workers' lines, because the text of a psycopg error contains it.
- The continuation lines of a `DETAIL` are dropped too, also when the message is too long for the collector to join.

**Tried out** on Docker Desktop, in a stack of its own, not the running one:

- The smoke test with `--logs --observability` passes. It fails when `DETAIL` lines aren't dropped, when Caddy's lines aren't emptied first, and when the proxy allows exports.
- Without credentials, the collector stops with its message, and `/healthz` of the rest of the stack stays `ok`.
- The proxy also refuses paths with `..`, encoded slashes and double slashes that end at an export.
- The collector used about 55 MB of memory, and under 200 MB with a full buffer.
- **Outage of the receiver with more lines than the buffer holds:** 26,000 lines all arrived afterwards. With 60,000 lines, Docker rotated its log file meanwhile, and only 20,844 arrived: Docker skips lines for a reader that has fallen behind. At this app's volume, that takes a long outage.

**Limits:**

- An unexpected exception in a worker is sent with its traceback. The message of such an exception can quote a value the worker was processing, for example a text it had read. Only `DETAIL` is removed from it.
- A failed statement typed by hand is sent with its values. The app's own statements have placeholders.

**Not tried:** the CI job itself, because nothing was pushed, and sending to the real Grafana Cloud.

**For ticket 07:** the collector stores its read position under all labels of a container, so `config.alloy` keeps only stable ones. Otherwise it would read the whole log again after each restart.

**For ticket 08:** the internal network between the apps and the collector doesn't exist yet, because nothing uses it so far. The collector also isn't on the database network yet (ticket 12).
