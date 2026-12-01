# 13 — OCR engine fallback

**What to build:** The worker reads every patch with `tessdata_fast` and reads it again with RapidOCR when the first result can't be trusted, so fewer values are wrong or missing.
- Both engines are loaded once when the worker starts, each limited to one thread.
- **Triggers:** a patch (city title plate, card text, stock strip, popup city name or goods cell) is read again when:
  - (a) no text was read;
  - (b) the text doesn't parse;
  - (c) it parses but fails validation;
  - (d) its confidence is below `OCR_FALLBACK_MIN_CONFIDENCE` (default 0.80).
- **Choosing a result:**
  - the result that validates wins; if both or neither validate, the one with higher confidence wins;
  - if the engines disagree, the other engine's text is added to the reading's warnings.
- **Partial patches never fall back**, including the stock strip of a cut-off card.
- Each extracted value's `engine` names the engine that produced it.

See the spec (stories 31–32; Implementation Decisions → Worker processing (engine fallback)).

**Blocked by:** 02 — Worker turns one image into a result document

**Status:** done

- [x] Each of the four triggers causes a RapidOCR read of exactly that patch. Tests can force each trigger with a fake engine.
- [x] Partial patches are never read again.
- [x] The kept result follows the selection rule, and disagreements show up as warnings.
- [x] `engine` is set per extracted value.
- [x] The threshold comes from `OCR_FALLBACK_MIN_CONFIDENCE`.
- [x] On the tracked test images, results are at least as accurate as `tessdata_fast` alone (scoring script).
- [x] Peak memory per worker with both engines stays in the measured range (about 200 MB).

## Comments

- Accuracy (scoring script, tracked images): stock 59/60 instead of 55/60 with `tessdata_fast` alone, every other field unchanged. The two values still wrong are on cut-off cards, which never fall back.
- Memory in the Docker image: the container's peak (cgroup `memory.peak`) is about 160 MB with both engines (83 MB `tessdata_fast`, 157 MB RapidOCR alone). Peak RSS is 245 MB, because it also counts shared library and model pages; the run completes under `--memory 160m`. Windows peak working set: 184 MB.
- Cost: a card's confidence is `min(max(name, weight line), price line)`, since the weight is checked against the named good's and the two vouch for each other. With it, 13 of 166 patches fall back at 0.80 (9 stock strips, 4 cards), and time per image rises from 258 to 332 ms (Docker). The default minimum is now 0.50, chosen from the confidence of `tessdata_fast`'s correct and wrong reads: all wrong reads scored 0.000, and 0.35-0.65 send the same reads to RapidOCR. At 0.50, 9 of 166 patches fall back (8 stock strips, 1 card), for 292 ms per image with the same accuracy. With the lowest line's confidence instead, `tessdata_fast`'s unsure item names (0.3-0.5 on correct reads) sent 47 of 96 cards to RapidOCR, for 819 ms per image and the same accuracy.
- "Disagree" means the two reads say different things (city, good, price, percentage, weight or stock), not merely different text. Two reads that both fail to parse don't warn.
- The market title plate's disagreement goes on every reading of the screen (or the observation's warnings when there is none), since its city belongs to all of them.
- Goods cells are partial when their popup row is, like the reading's `partial` flag.
- Tests force each trigger at Seam 2 with `tessdata_fast` wrapped to spoil one kind of patch and a second, renamed `tessdata_fast` as the fallback, so no test needs RapidOCR except one CLI check.
- With `OCR_ENGINE=rapidocr` the worker runs without a fallback.
