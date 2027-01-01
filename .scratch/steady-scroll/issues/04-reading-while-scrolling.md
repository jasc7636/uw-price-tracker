# 04 — Goods are read while scrolling

**What to build:** A member scrolls through a list without a pause, and almost everything that was fully visible is read, with no wrong values. See the spec, `.scratch/steady-scroll/spec.md`, "Choosing frames". It has the rule of the prototype in short, and its numbers as a starting point.

**Blocked by:** 01 — Opened cards, Nantes and Paper are read; 02 — Titles are recognised reliably; 03 — Incomplete cut-off cards are dropped, and a stock under the compass stays empty; `.scratch/needs-review/issues/01-routes-and-new-limits.md`

**Status:** ready-for-agent

- [ ] Still moments are found as before, at `VIDEO_SAMPLE_FPS`.
- [ ] Scrolling is tracked at `VIDEO_SCROLL_FPS`: new, by default 10, above 0 and at most 60. Another value stops the worker at start-up. It is next to `VIDEO_SAMPLE_FPS` in the example settings, the Compose file and the README.
- [ ] A frame is read when the list has moved by about a quarter of its visible height since the last one read, and when scrolling starts from a view that has not been read yet.
- [ ] Only a clear vertical shift counts as scrolling. After a change of the screen, no good has the wrong city.
- [ ] Both kinds of frames count for `VIDEO_MAX_OCR_FRAMES`. The warnings about it, and about a recording without a frame to read, have fitting words.
- [ ] Full-size frames are kept in memory as the language work does it: up to 12 with a known screen until the language is clear, and one at a time after that.
- [ ] For each of the ten recordings and the clip, this ticket notes how many frames with a known screen were needed until the language was clear. If more than 12 are often needed, the user decides whether to keep more.
- [ ] The clip `steady_scroll_es.mp4` and its labels move from the spec's folder to the worker's tests. The user has looked at both before they are committed.
- [ ] All 21 goods of the clip are read, in Spanish, and nothing is wrong or rejected.
- [ ] Generated videos test scrolling down and up, with pauses, from the first frame on, a fast flick, a change that is not a scroll, and more frames than the limit.
- [ ] The 83 goods of the real recording stay right. Its time, peak memory and number of frames before and after are noted in this ticket. The prototype took 50 s instead of 43 s.
- [ ] The worker's README describes how frames are chosen, with the new numbers.
