# 07 — Host and containers dashboard

**What to build:** The first metrics and the first dashboard: how busy the host is, what each container uses, and how full the disk is. It also settles whether container metrics work without privileged mode, and sets up the checks that all later dashboards rely on. See the spec, `.scratch/observability/spec.md`, sections "Metrics", "Access to Docker and the host" and "Dashboards".

**Blocked by:** 06 — Logs reach Grafana Cloud

**Status:** ready-for-agent

- [ ] Metrics for the host's CPU, memory, disk and network arrive, as well as CPU, memory, network and start time per container.
- [ ] An allow-list decides which metrics are sent.
- [ ] The collector still runs without privileged mode. It gets only the host folders it needs, read-only, and neither the environment file nor the uploads are readable in it.
- [ ] A container metric that would need privileged mode is left out. Which ones, if any, is in this ticket's comments and in the README.
- [ ] The dashboard is a JSON file with a fixed ID and an `environment` switch. It shows CPU, memory, disk and network of the host, and CPU, memory and restarts per container.
- [ ] CI checks with the stand-in receiver that:
  - every metric used in a dashboard file arrived, under the name Grafana gives it. The few that can't occur in CI are listed as exceptions.
  - the number of series is under 5,000
- [ ] The README describes importing and changing a dashboard, and that Docker Desktop shows its own Linux VM instead of Windows.
- [ ] By hand, once 01 is done: the dashboard shows local data in Grafana Cloud.
