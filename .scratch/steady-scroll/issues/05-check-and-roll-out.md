# 05 — Check the recordings, and roll out everything together

**What to build:** The ten languages, the new "Needs review" and the reading while scrolling come into production together, with one CI run and one deployment. Before that, the complete recordings are read once. An agent can do the check on the user's computer, where the recordings are. The operator does the installation, because it changes production. See the spec, `.scratch/steady-scroll/spec.md`, "Testing Decisions".

**Blocked by:** 04 — Goods are read while scrolling; all tickets of `.scratch/ocr-languages/` and of `.scratch/needs-review/`

**Status:** ready-for-human

Check (agent):

- [ ] The ten recordings and the five screenshots are read by the worker as it runs in production. Each still gets the right language.
- [ ] Almost all of the 47 priced goods that are fully visible in the Spanish and in the German recording are read. What is missing is listed with its reason.
- [ ] No accepted reading in any of them has a wrong city, good or price.
- [ ] This ticket gets a table with the frames read, the accepted and the rejected readings, and the time per file, next to the numbers from the check of the language work.
- [ ] The worker's peak memory is noted, with the longest recording and with the one that keeps the most frames until its language is clear.
- [ ] CI passes with all three pieces of work together, with the Compose smoke test.

Roll-out (operator):

- [ ] Everything is installed together, with the usual deploy command.
- [ ] If the production settings name `UPLOAD_MAX_FILE_BYTES` or `VIDEO_MAX_OCR_FRAMES`, they are checked: they win against the new defaults.
- [ ] Earlier uploads have the badge "English" or "No known screen".
- [ ] A screenshot in another language gets its language and its readings.
- [ ] A recording with steady scrolling gets the readings of the cities that were scrolled past.
- [ ] "Needs review" has no uploads of earlier cycles, and a member sees it for an upload of their own.
