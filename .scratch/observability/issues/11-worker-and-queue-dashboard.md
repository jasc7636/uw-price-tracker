# 11 — Worker and queue dashboard

**What to build:** A dashboard that shows how long the queue is, whether it moves, and how well and how fast the OCR works. See the spec, `.scratch/observability/spec.md`, sections "Metrics" and "Dashboards".

**Blocked by:** 09 — One trace per upload; 10 — Server dashboard

**Status:** ready-for-agent

- [ ] The server sends jobs waiting, jobs in processing, the age of the oldest waiting job, the total size of uploaded files and the configured number of workers. A job whose lease has run out counts as waiting. While the database can't be reached, these figures are left out.
- [ ] The worker sends:
  - attempts by kind and outcome: done, unreadable file, internal error, taken over
  - claims by attempt number
  - processing time by kind, and time per stage
  - reads by engine, fallback reads by trigger, and confidence
- [ ] The worker's counters start at zero for each known label value, so that the first error counts as an increase.
- [ ] An idle worker keeps sending metrics, so that a missing one can be noticed.
- [ ] The dashboard has the `environment` switch and shows all of these. Job panels link to the traces of that kind. The total size of uploaded files is added to the Host and containers dashboard.
- [ ] Tests at the server's main seam: the queue figures are right with waiting, processing and expired jobs.
- [ ] Tests at the job loop seam: finished, unreadable and internally failed jobs count under the right outcome.
- [ ] CI's checks of metric names and the number of series cover the new dashboard.
- [ ] By hand, once 01 is done: the dashboard shows local data, and its links work.
