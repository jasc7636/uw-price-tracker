# 03 — Worker logs as JSON

**What to build:** The worker logs one JSON object per line with the server's field names, so that one search works for both. See the spec, `.scratch/observability/spec.md`, section "Logs".

**Blocked by:** None — can start immediately

**Status:** done

- [x] Every line the job loop's process writes is one JSON object with `time`, `level` and `msg`, in the format the server uses.
- [x] Lines about a job carry its job ID, attempt and observation ID as fields, not only in the message.
- [x] An exception is a field of its line and doesn't spread over several lines.
- [x] Lines from libraries, and setup errors that stop the worker, use the same format.
- [x] The worker's command-line tool keeps its current output.
- [x] Tests at the job loop seam check the fields for a finished, an unreadable and an internally failed job.
- [x] The worker README describes the log format.

## Comments

**Python's logging alone wasn't enough.** FFmpeg, OpenCV, libpng and ONNX Runtime print plain text to stderr themselves. ONNX Runtime does so at every start, and the others for many unreadable files. Compose therefore starts `uncharted_waters_ocr.run_worker`, which runs the job loop as a second process and turns such lines into log lines. It costs about 20 MB of memory per worker.

**Why a second process and not a thread in the worker:** a thread would die with the worker, and the last message before a crash would be lost. Now a crash is logged too, as `the worker was killed` with the signal and the job's IDs, also when memory runs out.

**Added beyond the ticket:** every job ends with a line `job finished` with an `outcome`: `done`, `unreadable`, `internal_error` or `taken_over`. These are the outcomes the metrics need (ticket 11). A job whose database connection is lost has none.

**Privacy:** when the database refuses a document, only its main message is logged, because the details can quote whole rows.

**Limits:**

- Starting `uncharted_waters_ocr.worker` directly works, but then native libraries' lines stay plain text.
- An error while the worker's own modules are imported, as in a broken image, gives one log line per line of its traceback.

**For ticket 06:** lines with `"logger":"native"` always have the level `WARN`, because the libraries' own levels aren't known. A damaged video can cause dozens of them.

**For ticket 09:** `log_fields` in `json_log.py` adds fields to every line of a job, so the trace and span ID can go there.

**The smoke test** checks with `--logs` that every line of the workers is in the format. It wasn't run as a whole for this ticket, only this check, against the new worker's output and the old one's.
