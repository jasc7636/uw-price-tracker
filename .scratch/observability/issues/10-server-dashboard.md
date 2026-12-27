# 10 — Server dashboard

**What to build:** A dashboard that shows which API operations are used, slow or failing, and which uploads are refused. See the spec, `.scratch/observability/spec.md`, sections "Metrics" and "Dashboards".

**Blocked by:** 07 — Host and containers dashboard; 08 — Traces of API requests

**Status:** done

- [x] The server sends:
  - request count and duration by method, route pattern and status, with a bucket boundary at 2 seconds
  - upload sizes, and accepted and rejected files by reason
  - refused requests by problem type, such as a full queue or the alliance creation limit
  - figures of the database connection pool and the Go runtime
- [x] No metric has an alliance, observation or job as a label.
- [x] Counters start at zero for each known label value where the set is small and fixed.
- [x] The dashboard has the `environment` switch and shows all of these. Request panels link to the traces and logs of that operation.
- [x] Tests at the server's main seam, with metrics captured in memory, cover a successful, a failing and a refused request, and an accepted and a rejected file. They also check that no metric contains a token, an IP address or browser details.
- [x] CI's checks of metric names and the number of series cover the new dashboard.
- [x] By hand, once 01 is done: the dashboard shows local data, and its links work.

## Comments

Everything is built and tested. The last box was checked by the user in Grafana Cloud on 2026-12-27, with the steps in `deploy/grafana/README.md`: "Switching it on", then "Dashboards".

**How it works:** the server sends its metrics to the collector once a minute, over the same address as its traces. The server README, "Metrics", lists them. The dashboard is `deploy/grafana/dashboards/server.json`. Besides the data source for metrics, it has a choice for traces and logs, which its links use.

**Decided beyond the ticket:**

- Failed requests also have a counter of their own by operation, `api_failures_total`, which starts at zero. The request count by status can't, so an operation's first 500 wouldn't show there.
- Refused requests are counted for every problem type, not only a full queue and the alliance limit.
- Upload sizes are only those of accepted files. How large a rejected one is isn't known, because the server stops reading it.
- Duplicates are an outcome of their own. Files of an upload that was turned away or broke off aren't counted, because the client has to send them again.
- The panels show requests and files per minute, not bars with counts: bars would leave out what happens between the last value of one bar and the first of the next.
- Failures to send traces and metrics share the limit of one log line a minute.

**Limits:**

- Small numbers are approximate, and what happens in the first minute after a start can be missing.
- An operation's first request with a new status doesn't show in the request panels.

**Tried out** on Docker Desktop, in stacks of their own, not the running one:

- The smoke test passes with `--logs --observability` and, without observability, with `--video --logs`. There are 350 series.
- The dashboard was looked at in a local Grafana 13.4.1 with Tempo and Loki. The links of the panels for requests, failures and status were clicked, and their queries found the right traces and log lines.

**Not tried:** the CI job itself, because nothing was pushed. The choice for logs leaves out Grafana Cloud's own two log sources by their names, which are from memory.

**For ticket 11:** the collector already accepts metrics from the worker, without an allow-list. New instruments of the server come from `telemetry.Meter()`; `telemetry/pool.go` shows how to read figures at the time of sending.

**For ticket 13:**

- Use `api_failures_total` for the alert about failing requests, and `http_server_request_duration_seconds_count` for the share.
- When a client goes away during a query, the request still counts as failed (see ticket 08). One that goes away while the answer is being written doesn't.
