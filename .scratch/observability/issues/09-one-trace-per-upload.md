# 09 — One trace per upload

**What to build:** The trace of an upload goes on through the queue into the worker. One view shows the request, the wait in the queue, the OCR stages, the saved result and any retries. This is the largest ticket: it changes the database, the server and the worker together. See the spec, `.scratch/observability/spec.md`, section "Traces".

**Blocked by:** 03 — Worker logs as JSON; 08 — Traces of API requests. Not at the same time as 04, because both change `claim_job`.

**Status:** ready-for-agent

- [ ] A job stores the trace context of the request that queued it. It stays empty when tracing is off.
- [ ] `claim_job` also returns the trace context and the time the job was queued. A worker of the previous version still works with it, and the worker role's permissions stay as they are.
- [ ] Each attempt is a child of the upload request's span. A job without a trace context starts its own trace.
- [ ] The wait in the queue is a span of its own, on the first attempt only.
- [ ] The worker gives spans for the attempt, choosing a video's frames, each frame or image read, the stages the pipeline already times, the fallback and saving the result. There are none for single patches.
- [ ] Job spans carry observation ID, job ID, attempt, kind, engine and outcome. Unreadable files, internal errors and take-overs can be told apart.
- [ ] No span contains file names, OCR texts or prices.
- [ ] The worker's log lines of a job carry its trace and span ID.
- [ ] Without a collector address, or with one that can't be reached, jobs are processed as before.
- [ ] Tests at the server's main seam: `claim_job` returns the request's trace context and the queued time, also on a second attempt.
- [ ] Tests at the job loop seam, with spans captured in memory:
  - a first and a later attempt continue the trace, and a job without one starts its own
  - an image and a video give the expected spans, with one per frame read
  - outcomes are right for finished, unreadable and internally failed jobs
- [ ] The smoke test with observability checks that one uploaded screenshot arrives as a single trace with spans of both the server and the worker.
- [ ] The server and worker READMEs describe the new column, the changed function and the settings.
