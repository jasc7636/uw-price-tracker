# 01 — Grafana Cloud account and open questions

**What to build:** A Grafana Cloud stack that later tickets can send to, and answers to what the documentation left open. The user creates the account and does the steps in the web interface. An agent can prepare test files and write down the results. See the spec, `.scratch/observability/spec.md`, sections "Overall shape", "Alerts" and "Further Notes".

**Blocked by:** None — can start immediately

**Status:** ready-for-human

- [ ] A Grafana Cloud stack exists on the free plan, in an EU region.
- [ ] An access token that may only write logs, metrics and traces exists. It is in the user's own environment file together with the OTLP endpoint and the instance ID, and nowhere else.
- [ ] **Notifications:** a way to make sure that nothing is ever sent is found and tried with a test alert. The alert shows as firing in Grafana, and no mail arrives.
- [ ] **Importing alert rules twice:** it is known whether a second import of a Prometheus rule file with fixed IDs updates or duplicates the rules, and which steps give a clean update.
- [ ] **Importing a dashboard twice** with the same ID: it is known what Grafana asks and does.
- [ ] **Free plan:** it is known how many alert rules it allows, what happens above the limits, and whether a new account starts with a trial that changes retention or limits.
- [ ] The answers are in this ticket's comments. Ticket 13 turns them into README steps.
- [ ] Where an answer contradicts the spec, the spec is changed.
