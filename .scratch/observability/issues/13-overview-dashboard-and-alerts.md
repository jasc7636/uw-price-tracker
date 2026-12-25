# 13 — Overview dashboard and alerts

**What to build:** One page that shows whether everything is fine, and alerts for the problems worth acting on. Alerts show up in Grafana, and nothing is ever sent. See the spec, `.scratch/observability/spec.md`, sections "Dashboards" and "Alerts".

**Blocked by:** 01 — Grafana Cloud account and open questions; 10 — Server dashboard; 11 — Worker and queue dashboard; 12 — Database dashboard

**Status:** ready-for-agent

- [ ] The Overview dashboard has the `environment` switch. It shows firing alerts, the state of each part, request and error rates, queue length, uploads today and free disk space, and links to the other four dashboards.
- [ ] One file in Prometheus format holds every rule in the spec's table, with fixed IDs, a severity and a short text that says what to check first.
- [ ] Rules marked "each" are evaluated separately per environment. Rules marked "production" look only at production data.
- [ ] The error alert needs both more than 5% and at least 5 failed requests within 5 minutes. The queue alert fires after 15 minutes.
- [ ] CI's metric name check covers the alert file. The outside check's metric is a listed exception.
- [ ] The README has the steps for importing and updating rules and for switching notifications off, from the answers in 01. It says that the missing-data alert fires until production exists.
- [ ] By hand, with the user:
  - the rules are imported
  - a provoked local alert shows as firing, and no mail arrives
  - a second import does what the README says
  - no "production" rule fires because the local stack is stopped, apart from the missing-data one
