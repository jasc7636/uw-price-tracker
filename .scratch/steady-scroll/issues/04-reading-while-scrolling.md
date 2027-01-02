# 04 — Goods are read while scrolling

**What to build:** A member scrolls through a list without a pause, and almost everything that was fully visible is read, with no wrong values. See the spec, `.scratch/steady-scroll/spec.md`, "Choosing frames". It has the rule of the prototype in short, and its numbers as a starting point.

**Blocked by:** 01 — Opened cards, Nantes and Paper are read; 02 — Titles are recognised reliably; 03 — Incomplete cut-off cards are dropped, and a stock under the compass stays empty; `.scratch/needs-review/issues/01-routes-and-new-limits.md`

**Status:** ready-for-human

- [x] Still moments are found as before, at `VIDEO_SAMPLE_FPS`.
- [x] Scrolling is tracked at `VIDEO_SCROLL_FPS`: new, by default 10, above 0 and at most 60. Another value stops the worker at start-up. It is next to `VIDEO_SAMPLE_FPS` in the example settings, the Compose file and the README.
- [x] A frame is read when the list has moved by about a quarter of its visible height since the last one read, and when scrolling starts from a view that has not been read yet.
- [x] Only a clear vertical shift counts as scrolling. After a change of the screen, no good has the wrong city.
- [x] Both kinds of frames count for `VIDEO_MAX_OCR_FRAMES`. The warnings about it, and about a recording without a frame to read, have fitting words.
- [x] Full-size frames are kept in memory as the language work does it: up to 12 with a known screen until the language is clear, and one at a time after that.
- [x] For each of the ten recordings and the clip, this ticket notes how many frames with a known screen were needed until the language was clear. If more than 12 are often needed, the user decides whether to keep more.
- [ ] The clip `steady_scroll_es.mp4` and its labels move from the spec's folder to the worker's tests. The user has looked at both before they are committed.
- [x] All 21 goods of the clip are read, in Spanish, and nothing is wrong or rejected.
- [x] Generated videos test scrolling down and up, with pauses, from the first frame on, a fast flick, a change that is not a scroll, and more frames than the limit.
- [x] The 83 goods of the real recording stay right. Its time, peak memory and number of frames before and after are noted in this ticket. The prototype took 50 s instead of 43 s.
- [x] The worker's README describes how frames are chosen, with the new numbers.

## Comments

Done on 2027-01-02, except that the user still has to look at the clip and its labels. Both are in `worker/tests` (`imgs/steady_scroll_es.mp4`, `ground_truth/steady_scroll_es.json`), but not committed, and neither are the test and the sentence in the README that need them. The rules are in the worker's README, "Screen recordings".

- **Before and after,** read as the worker does, on the development computer. Time and memory of the first four were measured with nothing else running. Of the others, only the frames and readings are noted after the change, since they were read at the same time.

  | Recording | Frames before | After | Accepted before | After | Time before | After | Peak memory before | After |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Real recording | 125 | 159 | 83 | 83 | 37 s | 44 s | 306 MB | 306 MB |
  | Clip | 0 | 10 | 0 | 21 | 1 s | 4 s | 324 MB | 333 MB |
  | Spanish | 11 | 45 | 24 | 47 | 10 s | 18 s | 331 MB | 334 MB |
  | German | 13 | 43 | 34 | 47 | 12 s | 20 s | 336 MB | 344 MB |
  | French | 14 | 41 | 49 | 49 | 11 s | | 333 MB | |
  | Polish | 16 | 43 | 47 | 47 | 12 s | | 332 MB | |
  | Portuguese | 15 | 43 | 52 | 52 | 11 s | | 330 MB | |
  | Italian | 18 | 46 | 69 | 69 | 13 s | | 339 MB | |
  | Turkish | 17 | 48 | 68 | 68 | 14 s | | 340 MB | |
  | Romanian | 16 | 47 | 68 | 68 | 11 s | | 345 MB | |
  | Dutch | 18 | 45 | 68 | 68 | 12 s | | 340 MB | |
  | Indonesian | 18 | 48 | 68 | 68 | 11 s | | 340 MB | |

- **No value changed,** none was lost, and no price differs between the recordings. Only the real recording has rejected readings, the same 8 as before.
- **Frames with a known screen until the language was clear:** 1 in each of the ten recordings and in the clip, before and after. Since the tickets 01 and 02, a single frame has enough readable names. So 12 kept frames are more than enough.
- **Different from the prototype:** when scrolling starts from a view that hasn't been read, the last frame before it moved is read, and not the first one after. What is at the edge of the list is about to leave it.
- **Added:** two samples that hardly differ count as unmoved. Otherwise, a plain picture seemed to be scrolled, since every shift fits it.
- **A bug in the layout that scrolling made common:** the ornament of the title bar joins the last bit of a card with the next one. The name of the next city was then looked for too far up, which gave two rejected readings each in German and Portuguese. Fixed in `products_info.py`.
- **Known gap:** what only comes into view in the last moment before the recording ends or the screen changes is missed, if the list doesn't rest there for about half a second and hasn't moved by a quarter since the last frame read.
- **The generated videos** used to scroll from one still to the next. That is read now, so stills slide in from the side instead.
- **Not run:** the tests in the worker's Linux image. CI does that.
