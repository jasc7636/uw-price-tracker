# 14 — Go live

**What to build:** The production stack reports to Grafana Cloud under its own environment label, is checked from outside, and can be looked into through the tunnel. The user does this on the VPS. An agent can prepare and check. See the spec, `.scratch/observability/spec.md`, sections "Check from outside" and "MCP access".

**Blocked by:** 04 — Health endpoint; 05 — Debug role and MCP connections; 13 — Overview dashboard and alerts. Also needs a production host running the stack.

**Status:** ready-for-human

- [ ] The VPS has its own environment file with its own passwords and the environment `production`. No secret is reused from the local one, except what belongs to the Grafana Cloud stack.
- [ ] All five dashboards show production data when switched to it, including the real host's figures.
- [ ] The missing-data alert has stopped firing.
- [ ] The outside check calls `/healthz` every 5 minutes from two locations. It has the custom label `deployment_environment_name` with the value `production` (see `deploy/grafana/README.md`, "Alerts"). Stopping the site makes its alert fire.
- [ ] A query through `uw-db-prod` works with the tunnel open and fails with it closed. A write is refused.
- [ ] Postgres and the Docker proxy can't be reached from the internet.
- [ ] After more than 14 days: Caddy's full log has no entry older than 14 days.
- [ ] The number of series is well below the free plan's limit.
- [ ] After the first weeks, the alert thresholds are compared with real traffic and adjusted.
