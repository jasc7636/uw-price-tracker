# 08 — Traces of API requests

**What to build:** Every API request is a trace with its database queries, so that a slow price or route request can be explained. Its log lines carry the trace ID. See the spec, `.scratch/observability/spec.md`, sections "Failure behaviour", "Privacy rules", "Traces" and "Logs".

**Blocked by:** 06 — Logs reach Grafana Cloud

**Status:** ready-for-human

- [x] Every API request gives one trace, named after its method and route pattern, with a span per database query. Requests to `/healthz` and for static files give none.
- [x] SQL appears as statement text with placeholders, never with arguments.
- [x] No raw URL, query string or header is recorded.
- [x] A trace header sent by a client is ignored.
- [x] Requests that fail with a 5xx are marked as errors.
- [x] Every log line written within a request carries its trace and span ID. The access log line also has the route pattern.
- [x] Without a collector address, no exporter is set up. With one that can't be reached, requests succeed without delay, and failed exports are logged at most once a minute. Shutting down waits only a few seconds.
- [x] Tests at the server's main seam, with spans captured in memory, cover the points above. They look for tokens in all the ways the access log test already covers, and for the client's IP address and browser details.
- [x] The smoke test with observability checks that a request's trace arrives.
- [x] The server README describes the new settings.
- [ ] By hand, once 01 is done: a trace opens in Grafana Cloud, and its log lines are one click away in both directions.

## Comments

Everything is built and tested except the last box. The steps for it are in `deploy/grafana/README.md`: "Switching it on", then "Finding traces".

**The switch:** `COMPOSE_PROFILES` also gives the server the collector's address, as `OTEL_EXPORTER_OTLP_ENDPOINT`. It has to be set in `.env` or the environment: with `docker compose --profile observability`, the server gets no address and records no traces.

**Open for the last box:** Grafana's documentation doesn't say whether the data sources of a new stack already link logs and traces. So that a link by label works, the collector also sets the trace ID on the log record itself. If the links are missing, the README says what to set up.

**Decided beyond the ticket:**

- The server doesn't send again what the collector didn't accept. Traces are lost while the collector is down, or while its memory is full because Grafana Cloud can't be reached.
- A failed query's span has Postgres's error code, but not its message, which can quote values.
- The environment's name is added by the collector. The server doesn't know it.
- Without a collector address, log lines have no trace ID. The route pattern is always there.

**Tried out** on Docker Desktop, in a stack of its own, not the running one:

- The smoke test with `--logs --observability` passes, and so does the one with `--logs` after switching observability off as in the README.
- With the collector stopped, requests took a few milliseconds, the log had one line about failed exports, and the server stopped after 3 seconds.
- The server's tests fail when query arguments, the URL or the client's address are recorded, and when queries outside of requests get spans.

**Not tried:** the CI job itself, because nothing was pushed, and sending to the real Grafana Cloud.

**For tickets 10 and 13:** when a client goes away during a query, the server answers 500 to nobody, as before. That request is an error in the log and in its trace (from reading the code, not tried). It would also count for the alert about failing requests.

**For ticket 09:** the network between the apps and the collector is `otlp`. The worker isn't on it yet. The smoke test accepts only spans of the server so far (`check_received`).
