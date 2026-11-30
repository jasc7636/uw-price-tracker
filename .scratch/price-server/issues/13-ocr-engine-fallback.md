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

**Status:** ready-for-agent

- [ ] Each of the four triggers causes a RapidOCR read of exactly that patch. Tests can force each trigger with a fake engine.
- [ ] Partial patches are never read again.
- [ ] The kept result follows the selection rule, and disagreements show up as warnings.
- [ ] `engine` is set per extracted value.
- [ ] The threshold comes from `OCR_FALLBACK_MIN_CONFIDENCE`.
- [ ] On the tracked test images, results are at least as accurate as `tessdata_fast` alone (scoring script).
- [ ] Peak memory per worker with both engines stays in the measured range (about 200 MB).
