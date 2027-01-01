# 08 — Check all recordings

**What to build:** The complete recordings are read once, before the languages come into production. An agent can do that on the user's computer, where the recordings are. The installation is part of `.scratch/steady-scroll/issues/05-check-and-roll-out.md`, because the languages, "Needs review" and the reading while scrolling are rolled out together. See the spec, `.scratch/ocr-languages/spec.md`, "Testing Decisions" and "Further Notes".

**Blocked by:** 06 — Spanish, French, Portuguese, Italian and Romanian uploads are read; 07 — Polish, Turkish, Dutch and Indonesian uploads are read

**Status:** ready-for-agent

- [ ] The ten recordings and the five screenshots are read by the worker as it runs in production. Each gets the right language.
- [ ] No accepted reading has a wrong city or good.
- [ ] This ticket gets a table with the language, the accepted and the rejected readings, and the time per file.
- [ ] Goods that are missing because of steady scrolling (Spanish and German) are listed but don't count as errors.
