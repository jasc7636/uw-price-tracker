# 06 — Logs reach Grafana Cloud

**What to build:** With one setting, the logs of the server, the workers, Postgres and Caddy arrive in Grafana Cloud, without personal data. Without the setting, the stack runs exactly as before. CI proves both against a stand-in for Grafana Cloud. This is the base for all later tickets. See the spec, `.scratch/observability/spec.md`, sections "Overall shape", "Failure behaviour", "Privacy rules", "Logs" and "Access to Docker and the host".

**Blocked by:** 02 — Log limits and Caddy's two logs

**Status:** ready-for-agent

- [ ] One setting in the environment file starts the collector and the Docker proxy. The example file lists the new settings. Without them, no new container runs and nothing else changes.
- [ ] Switched on without credentials, the collector stops with a clear message, and the rest of the stack runs.
- [ ] Every log line carries the labels environment, service and level. The environment is `local` unless set otherwise.
- [ ] All data leaves through one OTLP endpoint, which a setting can redirect.
- [ ] **Docker proxy:** only it mounts the Docker socket. It publishes no port, and only the collector reaches it. It allows the listed `GET` requests by path, and answers 403 to everything else.
- [ ] **Collector:** no privileged mode, no extra capabilities, a memory limit, and a bounded buffer while Grafana Cloud can't be reached.
- [ ] The workers and Postgres still have no route to the internet.
- [ ] Caddy's lines are reduced to the allow-list, and lines that can't be parsed are dropped. Postgres's `DETAIL` lines and Caddy's lines about `/healthz` are dropped.
- [ ] A new CI run of the Compose smoke test with observability on, against a stand-in receiver, checks that:
  - logs of all four services arrive
  - nothing received contains the run's token, the client's IP address or the test's browser name
  - the Docker proxy answers 403 to creating a container, running a command in one and exporting its files
  - an upload is still processed while the receiver is stopped
- [ ] The smoke test without observability stays.
- [ ] A README next to the Grafana files says how to switch it on. The main README's architecture section shows the new containers.
- [ ] By hand, once 01 is done: the logs are searchable in Grafana Cloud.
