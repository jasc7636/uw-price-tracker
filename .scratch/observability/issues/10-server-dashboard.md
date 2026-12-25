# 10 — Server dashboard

**What to build:** A dashboard that shows which API operations are used, slow or failing, and which uploads are refused. See the spec, `.scratch/observability/spec.md`, sections "Metrics" and "Dashboards".

**Blocked by:** 07 — Host and containers dashboard; 08 — Traces of API requests

**Status:** ready-for-agent

- [ ] The server sends:
  - request count and duration by method, route pattern and status, with a bucket boundary at 2 seconds
  - upload sizes, and accepted and rejected files by reason
  - refused requests by problem type, such as a full queue or the alliance creation limit
  - figures of the database connection pool and the Go runtime
- [ ] No metric has an alliance, observation or job as a label.
- [ ] Counters start at zero for each known label value where the set is small and fixed.
- [ ] The dashboard has the `environment` switch and shows all of these. Request panels link to the traces and logs of that operation.
- [ ] Tests at the server's main seam, with metrics captured in memory, cover a successful, a failing and a refused request, and an accepted and a rejected file. They also check that no metric contains a token, an IP address or browser details.
- [ ] CI's checks of metric names and the number of series cover the new dashboard.
- [ ] By hand, once 01 is done: the dashboard shows local data, and its links work.
