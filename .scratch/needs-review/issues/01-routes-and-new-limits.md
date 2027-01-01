# 01 — "Routes" instead of "Analyzer", and higher limits

**What to build:** Four small changes of names and defaults. The page for trade routes is called "Routes". Its search in "Current stock" mode may take 1.5 seconds, so that it finds longer routes. A file may have 500 MB, so that a recording of two and a half minutes from a new phone fits. Up to 300 frames are read per recording. See the spec, `.scratch/needs-review/spec.md`, "Routes", and `.scratch/steady-scroll/spec.md`, "Defaults".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

Routes:

- [ ] The entry in the main navigation and the title of the page say "Routes". The address stays, and old links work.
- [ ] In "Current stock" mode, the search stops after the first sailing at which 1.5 seconds have passed. A test with a clock shows that it goes on after 1 second and stops after 1.5.
- [ ] The other modes have no time limit, as before. The bound of their speed test stays at 1 second.
- [ ] The message for a search that was cut short stays.

Limits:

- [ ] `UPLOAD_MAX_FILE_BYTES` is 500,000,000 by default, and `VIDEO_MAX_OCR_FRAMES` is 300. Both can still be set.
- [ ] They are changed wherever they are written down: server, worker, Compose file, example settings, contract with its generated code, fake backend, READMEs.
- [ ] The dashboard that groups files into up to and over 200 MB uses the new limit. If the metric behind it has such a limit too, that is changed as well.
- [ ] The length of 180 seconds and the sizes of requests and chunks stay.
- [ ] The server's README says how much disk space unfinished uploads can now take (20 files of 500 MB are 10 GB).

Checks:

- [ ] Tests of the default limits at the existing seams: the server over HTTP, and the settings of the worker.
- [ ] All tracked images and the real recording keep their results.
