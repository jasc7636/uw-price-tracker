# 08 — Check all recordings, and roll out

**What to build:** Members can upload in all eleven languages in production. Before that, the complete recordings are read once. An agent can do the check on the user's computer, where the recordings are. The operator does the installation, because it changes production. See the spec, `.scratch/ocr-languages/spec.md`, "Testing Decisions" and "Further Notes".

**Blocked by:** 06 — Spanish, French, Portuguese, Italian and Romanian uploads are read; 07 — Polish, Turkish, Dutch and Indonesian uploads are read

**Status:** ready-for-human

Check (agent):

- [ ] The ten recordings and the five screenshots are read by the worker as it runs in production. Each gets the right language.
- [ ] No accepted reading has a wrong city or good.
- [ ] This ticket gets a table with the language, the accepted and the rejected readings, and the time per file.
- [ ] Goods that are missing because of steady scrolling (Spanish and German) are listed but don't count as errors.

Roll-out (operator):

- [ ] Tickets 02 to 07 are installed together, with the usual deploy command. 01 may be installed earlier.
- [ ] Earlier uploads have the badge "English" or "No known screen".
- [ ] A screenshot in another language that is uploaded in production gets its language and its readings.
