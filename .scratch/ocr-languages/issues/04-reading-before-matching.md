# 04 — The worker reads all text before it matches names

**What to build:** Preparation without a visible change. The worker first reads the text of all frames of an upload, and then interprets it. That makes room for deciding the language of the whole upload in between. See the spec, `.scratch/ocr-languages/spec.md`, "Deciding the language (worker)".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] Between the two steps there is one place where the text of all frames is known and no name has been matched yet.
- [ ] The second OCR engine is still used only where the first one's text makes no sense. That is decided after this place, with the picture at hand.
- [ ] No more than one full-size frame is in memory at a time, and nothing large per frame is kept. Decoding a recording once more is fine.
- [ ] Results are the same as before for all tracked images and the real recording: values, confidences, engines, raw texts, warnings, places and pictures.
- [ ] The time and the peak memory for the real recording are measured before and after, and noted in this ticket. Neither grows noticeably.
- [ ] The existing tests pass. They change only where they name something internal that moved.
- [ ] The worker's README describes the two steps.
