# 11 — Worker and queue dashboard

**What to build:** A dashboard that shows how long the queue is, whether it moves, and how well and how fast the OCR works. See the spec, `.scratch/observability/spec.md`, sections "Metrics" and "Dashboards".

**Blocked by:** 09 — One trace per upload; 10 — Server dashboard

**Status:** done

- [x] The server sends jobs waiting, jobs in processing, the age of the oldest waiting job, the total size of uploaded files and the configured number of workers. A job whose lease has run out counts as waiting. While the database can't be reached, these figures are left out.
- [x] The worker sends:
  - attempts by kind and outcome: done, unreadable file, internal error, taken over
  - claims by attempt number
  - processing time by kind, and time per stage
  - reads by engine, fallback reads by trigger, and confidence
- [x] The worker's counters start at zero for each known label value, so that the first error counts as an increase.
- [x] An idle worker keeps sending metrics, so that a missing one can be noticed.
- [x] The dashboard has the `environment` switch and shows all of these. Job panels link to the traces of that kind. The total size of uploaded files is added to the Host and containers dashboard.
- [x] Tests at the server's main seam: the queue figures are right with waiting, processing and expired jobs.
- [x] Tests at the job loop seam: finished, unreadable and internally failed jobs count under the right outcome.
- [x] CI's checks of metric names and the number of series cover the new dashboard.
- [x] By hand, once 01 is done: the dashboard shows local data, and its links work.

## Comments

Everything is built and tested. The last box was checked by the user in Grafana Cloud on 2026-12-27, with the steps in `deploy/grafana/README.md`: "Switching it on", then "Dashboards".

**How it works:** the server reads the queue's figures from the database each time it sends its metrics. The workers send their own metrics to the collector once a minute, over the same address as their traces. The server README and the worker README list them under "Metrics". The dashboard is `deploy/grafana/dashboards/worker.json`.

**Decided beyond the ticket:**

- **A bug in the OCR now ends a job as `internal_error`.** Until now, every failure of an image counted as `unreadable`, and the member was told that the file can't be read. Only a file that can't be decoded does now. In a video, a frame that fails still only gives a warning, whatever the reason.
- **The claim of a job's third attempt is sent at once,** before the file is read, and the worker waits up to 2 seconds for that. Otherwise a worker that dies within a minute takes the only sign of it along. The zeros are sent at the start for the same reason.
- Processing time is only that of jobs that were done, because the others can end early or late.
- `button_labels` is a trigger of its own: the classifier has the fallback engine read the market's buttons again.
- Metrics have the ID of the worker's container as a label. Without it, several workers would send different values for the same series.
- When the database can't be reached, the configured number of workers is left out too.
- The smoke test checks that every worker sends metrics.

**Limits:**

- A worker that stops, or whose container is created anew, counts as running for about five more minutes.
- A worker's first job after a start doesn't show in its processing time, stages and confidence.
- Claims of the first two attempts are lost if the worker dies before the next minute's sending.

**Also changed:** `test_every_attempt_continues_the_uploads_trace` compares Postgres's clock with the computer's, and failed once by 0.12 s. It now allows a second.

**Tried out** on Docker Desktop, in stacks of their own, not the running one:

- The smoke test passes with `--video --logs --observability` and two workers, and without observability with `--video --logs`. There are 548 series with two workers.
- A worker was killed right after it took a job for the third time. The claim arrived, and showed as an increase.
- The dashboard was looked at in a local Grafana 13.4.1 with Tempo, with images, videos and damaged files. The links of three panels were clicked, and the one of "Processing time" was opened by its address. They find the right traces.

**Not tried:** the CI job itself, because nothing was pushed.

**For ticket 13:**

- An internal error is `job_attempts_total{outcome="internal_error"}`, a third attempt `job_claims_total{attempt="3"}`, and the queue `queue_oldest_waiting_age_seconds`.
- `workers_configured` is missing while the database can't be reached. The running workers are counted by `service_instance_id`, as in the panel "Workers".
