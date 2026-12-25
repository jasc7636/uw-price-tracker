# 03 — Worker logs as JSON

**What to build:** The worker logs one JSON object per line with the server's field names, so that one search works for both. See the spec, `.scratch/observability/spec.md`, section "Logs".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] Every line the job loop's process writes is one JSON object with `time`, `level` and `msg`, in the format the server uses.
- [ ] Lines about a job carry its job ID, attempt and observation ID as fields, not only in the message.
- [ ] An exception is a field of its line and doesn't spread over several lines.
- [ ] Lines from libraries, and setup errors that stop the worker, use the same format.
- [ ] The worker's command-line tool keeps its current output.
- [ ] Tests at the job loop seam check the fields for a finished, an unreadable and an internally failed job.
- [ ] The worker README describes the log format.
