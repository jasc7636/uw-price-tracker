# 04 — The worker reads all text before it matches names

**What to build:** Preparation without a visible change. The worker first reads the text of all frames of an upload, and then interprets it. That makes room for deciding the language of the whole upload in between. See the spec, `.scratch/ocr-languages/spec.md`, "Deciding the language (worker)".

**Blocked by:** None — can start immediately

**Status:** done

- [x] Between the two steps there is one place where the text of all frames is known and no name has been matched yet.
- [x] The second OCR engine is still used only where the first one's text makes no sense. That is decided after this place, with the picture at hand.
- [x] No more than one full-size frame is in memory at a time, and nothing large per frame is kept. Decoding a recording once more is fine.
- [x] Results are the same as before for all tracked images and the real recording: values, confidences, engines, raw texts, warnings, places and pictures.
- [x] The time and the peak memory for the real recording are measured before and after, and noted in this ticket. Neither grows noticeably.
- [x] The existing tests pass. They change only where they name something internal that moved.
- [x] The worker's README describes the two steps.

## Comments

- **The place between the steps** is in `ObservationProcessor._read_video` for recordings, and in `Pipeline.process` for a single image, which is also what the command-line tool uses.
- **The market's buttons are the exception:** the second engine may still read them in the first step. They tell which screen it is, and without the screen it isn't known what to read. Like the popup's title, they are labels and not names.
- **Same results:** compared with the version before, byte by byte, the result documents (without the processing time) and the pictures are the same for all tracked images and the real recording. So are those of the two other English recordings, and of the German and the Indonesian one. For the images, including the five screenshots in other languages, the records of the command-line tool are the same too, without the times.
- **Measured for the real recording** on the development machine, two runs each:

  |  | Before | After |
  | --- | --- | --- |
  | Time | 35.3 and 34.7 s | 36.3 and 35.7 s |
  | Time on a single core, one run | 52.4 s | 60.7 s |
  | Peak memory (working set) | 299 and 302 MB | 298 and 299 MB |

  All of the added time is the third decoding. It uses several cores, so it takes about 2 s with all of them free, and about 8 s with one. On a server whose workers keep all cores busy, the second number is the realistic one. The ticket allows decoding once more, so nothing was done about it.
- **The stock is read for every card** on the Purchase tab that isn't sold out, also for the few whose text then turns out to hold neither a name nor a price. Before, those were skipped.
- **A frame that fails** no longer stays in memory while the following ones are processed. That was so before as well, and the review found it.
- **Traces** have a new span `interpret frame` per frame of a recording. The test of a recording's spans changed for it. The metrics still have one time per stage and frame.
