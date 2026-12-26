# 09 — One trace per upload

**What to build:** The trace of an upload goes on through the queue into the worker. One view shows the request, the wait in the queue, the OCR stages, the saved result and any retries. This is the largest ticket: it changes the database, the server and the worker together. See the spec, `.scratch/observability/spec.md`, section "Traces".

**Blocked by:** 03 — Worker logs as JSON; 08 — Traces of API requests. Not at the same time as 04, because both change `claim_job`.

**Status:** done

- [x] A job stores the trace context of the request that queued it. It stays empty when tracing is off.
- [x] `claim_job` also returns the trace context and the time the job was queued. A worker of the previous version still works with it, and the worker role's permissions stay as they are.
- [x] Each attempt is a child of the upload request's span. A job without a trace context starts its own trace.
- [x] The wait in the queue is a span of its own, on the first attempt only.
- [x] The worker gives spans for the attempt, choosing a video's frames, each frame or image read, the stages the pipeline already times, the fallback and saving the result. There are none for single patches.
- [x] Job spans carry observation ID, job ID, attempt, kind, engine and outcome. Unreadable files, internal errors and take-overs can be told apart.
- [x] No span contains file names, OCR texts or prices.
- [x] The worker's log lines of a job carry its trace and span ID.
- [x] Without a collector address, or with one that can't be reached, jobs are processed as before.
- [x] Tests at the server's main seam: `claim_job` returns the request's trace context and the queued time, also on a second attempt.
- [x] Tests at the job loop seam, with spans captured in memory:
  - a first and a later attempt continue the trace, and a job without one starts its own
  - an image and a video give the expected spans, with one per frame read
  - outcomes are right for finished, unreadable and internally failed jobs
- [x] The smoke test with observability checks that one uploaded screenshot arrives as a single trace with spans of both the server and the worker.
- [x] The server and worker READMEs describe the new column, the changed function and the settings.

## Comments

**How it works:** migration `0009_job_trace_context.sql` adds `jobs.trace_context` and creates `claim_job` anew. The worker's spans are in `tracing.py`, and sending them in `trace_export.py`. The worker README, "Traces", lists every span.

**Decided beyond the ticket:**

- Observation ID, job ID, attempt, kind and engine are on the spans of the attempt and of the wait. The outcome is only on the attempt. The spans below have none of them, because a search by observation ID finds the whole trace.
- An unreadable file and an internal error mark the attempt as an error, a take-over doesn't.
- The time of the `fallback` span is also part of `classify` or `ocr`.
- `run_worker` adds the trace and span ID to native libraries' lines and to the line about a crash too.
- The worker tries for up to 10 seconds to send spans again. The server doesn't.

**Limits:**

- A worker that is killed loses the span of its attempt. The next attempt's span shows `attempt` 2, and the log lines of the lost one have the trace's ID.
- The second decoding of a video has no span. It shows as gaps between the frames.
- OpenTelemetry takes about 12 MB more memory per worker, only with observability on.

**For ticket 11:** the pipeline's `_stage` and the two uses of `tracing.stage("fallback", …)` are the places that know the time per stage and the reads.

**For tests in parallel:** two runs that migrate at the same moment on one Postgres server can fail with `tuple concurrently updated`, because both set the password of `uw_worker`. It was so before. Give each run a server of its own.
