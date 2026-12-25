# 08 — Traces of API requests

**What to build:** Every API request is a trace with its database queries, so that a slow price or route request can be explained. Its log lines carry the trace ID. See the spec, `.scratch/observability/spec.md`, sections "Failure behaviour", "Privacy rules", "Traces" and "Logs".

**Blocked by:** 06 — Logs reach Grafana Cloud

**Status:** ready-for-agent

- [ ] Every API request gives one trace, named after its method and route pattern, with a span per database query. Requests to `/healthz` and for static files give none.
- [ ] SQL appears as statement text with placeholders, never with arguments.
- [ ] No raw URL, query string or header is recorded.
- [ ] A trace header sent by a client is ignored.
- [ ] Requests that fail with a 5xx are marked as errors.
- [ ] Every log line written within a request carries its trace and span ID. The access log line also has the route pattern.
- [ ] Without a collector address, no exporter is set up. With one that can't be reached, requests succeed without delay, and failed exports are logged at most once a minute. Shutting down waits only a few seconds.
- [ ] Tests at the server's main seam, with spans captured in memory, cover the points above. They look for tokens in all the ways the access log test already covers, and for the client's IP address and browser details.
- [ ] The smoke test with observability checks that a request's trace arrives.
- [ ] The server README describes the new settings.
- [ ] By hand, once 01 is done: a trace opens in Grafana Cloud, and its log lines are one click away in both directions.
