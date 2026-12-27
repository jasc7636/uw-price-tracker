# 07 — Host and containers dashboard

**What to build:** The first metrics and the first dashboard: how busy the host is, what each container uses, and how full the disk is. It also settles whether container metrics work without privileged mode, and sets up the checks that all later dashboards rely on. See the spec, `.scratch/observability/spec.md`, sections "Metrics", "Access to Docker and the host" and "Dashboards".

**Blocked by:** 06 — Logs reach Grafana Cloud

**Status:** done

- [x] Metrics for the host's CPU, memory, disk and network arrive, as well as CPU, memory, network and start time per container.
- [x] An allow-list decides which metrics are sent.
- [x] The collector still runs without privileged mode. It gets only the host folders it needs, read-only, and neither the environment file nor the uploads are readable in it.
- [x] A container metric that would need privileged mode is left out. Which ones, if any, is in this ticket's comments and in the README.
- [x] The dashboard is a JSON file with a fixed ID and an `environment` switch. It shows CPU, memory, disk and network of the host, and CPU, memory and restarts per container.
- [x] CI checks with the stand-in receiver that:
  - every metric used in a dashboard file arrived, under the name Grafana gives it. The few that can't occur in CI are listed as exceptions.
  - the number of series is under 5,000
- [x] The README describes importing and changing a dashboard, and that Docker Desktop shows its own Linux VM instead of Windows.
- [x] By hand, once 01 is done: the dashboard shows local data in Grafana Cloud.

## Comments

Everything is built and tested. The last box was checked by the user in Grafana Cloud on 2026-12-27, with the steps in `deploy/grafana/README.md`: "Switching it on", then "Dashboards".

**Container metrics work without privileged mode, and none had to be left out.** They don't come from cAdvisor, though:

- With Docker's containerd image store (storage driver `overlayfs`), the cAdvisor in Alloy 1.21.3 finds Docker's containers only through containerd's socket. Whoever has that controls the host. This was tried out.
- With the older image store, it reads a file per container under `/var/lib/docker`, which only root can. This is from its source code, not tried.
- So the Docker proxy writes a page in Prometheus's format from Docker's statistics (`container-metrics.txt`, a Caddy template), and the collector reads that. It needs no further image and no folder of the host. The metrics have cAdvisor's names.

**Host metrics** need a single file of the host, `/proc/1/net/dev`, for its network traffic. CPU, memory and disk activity are visible in every container, and how full a disk is can be seen from the collector's own mounts. The spec is updated.

**Changed on 2026-12-27: the host's network traffic is no longer measured,** only that of each container. On CI's Linux runner, Docker can't mount `/proc/1/net/dev` ("no such file or directory"), so the collector didn't start. Mounting all of `/proc` would have shown the collector the host's processes.

**The stand-in** now has a Prometheus behind it, which names metrics by the same rules as Grafana Cloud. The smoke test sends it every query of the dashboards. For that, it has to wait for two collections a minute apart, which takes one to two minutes.

**Tried out** on Docker Desktop, in a stack of its own, not the running one:

- The smoke test with `--logs --observability` passes, and so does the one without observability. There are 203 series with 16 CPU cores.
- It fails when a dashboard uses a metric that isn't sent, ignores the `environment` switch or has no fixed ID, when there are too many series, and when the collector has another mount.
- The dashboard was looked at in a local Grafana 13.4.1.

**Limits:**

- Start times are read once a minute, so several restarts within a minute count as one.
- If `media/` is a disk of its own, how full it is isn't measured.
- If a container is removed at the moment the page is written, all containers have a gap of a minute.

**Not tried:** a Linux host and the CI job itself, because nothing was pushed.

**For tickets 08 to 13:**

- A new metric has to be added to the allow-list in `config.alloy`, if the collector scrapes it.
- The environment's label is `deployment_environment_name`, as for the logs.
- Queries with `$__rate_interval` need *Min step* `1m`.
- Metrics that can't occur in CI go into `METRICS_NOT_IN_CI` in `deploy/smoke_test.py`. It is still empty.

**For ticket 13:** `docker` and `project` are mostly the same disk. The disk alert should group by `device`, or it fires twice.
