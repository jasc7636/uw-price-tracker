# 13 — Overview dashboard and alerts

**What to build:** One page that shows whether everything is fine, and alerts for the problems worth acting on. Alerts show up in Grafana, and nothing is ever sent. See the spec, `.scratch/observability/spec.md`, sections "Dashboards" and "Alerts".

**Blocked by:** 01 — Grafana Cloud account and open questions; 10 — Server dashboard; 11 — Worker and queue dashboard; 12 — Database dashboard

**Status:** ready-for-human

- [x] The Overview dashboard has the `environment` switch. It shows firing alerts, the state of each part, request and error rates, queue length, uploads today and free disk space, and links to the other four dashboards.
- [x] One file in Prometheus format holds every rule in the spec's table, with fixed IDs, a severity and a short text that says what to check first.
- [x] Rules marked "each" are evaluated separately per environment. Rules marked "production" look only at production data.
- [x] The error alert needs both more than 5% and at least 5 failed requests within 5 minutes. The queue alert fires after 15 minutes.
- [x] CI's metric name check covers the alert file. The outside check's metric is a listed exception.
- [x] The README has the steps for importing and updating rules and for switching notifications off, from the answers in 01. It says that the missing-data alert fires until production exists.
- [ ] By hand, with the user:
  - [x] the rules are imported
  - [x] a provoked local alert shows as firing, and no mail arrives
  - [x] a second import does what the README says
  - [ ] no "production" rule fires because the local stack is stopped, apart from the missing-data one

## Comments

Everything is built and tested except the last point of the last box. The steps for it are in `deploy/grafana/README.md`, "Alerts".

**Checked by the user in Grafana Cloud** on 2026-12-27:

- The rules were imported, and "Production data is missing" fires as expected.
- A transaction that was kept open made "Transaction open for too long" fire. No mail arrived.
- The second import worked as the README says.
- **Still open:** which alerts fire while the local stack is stopped.

**How it works:** the rules are in `deploy/grafana/uw-alerts.yaml`, their tests in `uw-alerts.test.yaml` next to it. CI runs these with Prometheus's `promtool`. The smoke test's Prometheus also loads the rules, and the test checks that each can be evaluated and that everything it asks for arrives. The dashboard is `deploy/grafana/dashboards/overview.json`.

**Decided beyond the ticket:**

- **The alert about failed jobs stays for an hour.** Nothing is sent, so a single failure would otherwise be gone before anyone looks.
- **The outside check has to fail from both locations.** A problem at only one of them doesn't fire. The spec is updated for this and the point above.
- Prices and routes are measured separately, so that many fast price requests can't hide slow routes.
- "Production data is missing" says which part is missing: the collector, the server or the workers.
- Failed requests are counted by subtraction and not with `increase()`, which shows 4 failures as up to 5.
- The outside check needs the custom label `deployment_environment_name=production`. Ticket 14 says so.

**Limits:**

- A new container's first start doesn't count, so the restart alert fires one start later there.
- While the database can't be reached, missing workers don't show. The alert about Postgres fires instead.
- Above 90%, a disk has both the warning and the critical alert.

**Also changed:** the smoke test waits for the query statistics now. On a stack that had run for a while, it looked for them before the collector had read them.

**Tried out** on Docker Desktop, in a stack of its own, not the running one:

- The smoke test passes with `--logs --observability`, with 647 series. Its new check notices a rule that asks for something that isn't sent.
- The rules were imported three times into a local Grafana 13.4.1, through the interface that its import page uses. There were 13 rules each time.
- A job whose file had been deleted made "Job failed for an internal reason" fire for `local` within about two minutes. For production, only "Production data is missing" fired.
- The dashboard was looked at there in both environments, and one of its links was clicked.

**Not tried:** the CI job itself, because nothing was pushed, and the outside check. Its label is from Grafana's documentation.
