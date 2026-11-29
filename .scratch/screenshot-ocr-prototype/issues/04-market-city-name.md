# 04 — City name on market screens

**What to build:** Purchase and Sell records report which city they belong to. The city title plate at the top left of the header is found by colour and edges in the region where it's expected, and read with `read_line`. The text is fuzzy-matched against the hardcoded `CITIES` constant (the 40 cities from the README table, spelled "Nassau" and "St. George’s", including Athens and Santo Domingo). The record always carries `city_raw`, plus `city_matched` (the canonical name if the best score is at least 80, otherwise null) and the score. See the spec ("Market screen" stories 19–21; Implementation Decisions → Reference data, Fuzzy matching).

**Blocked by:** 02 — Screen classification

**Status:** resolved

- [x] `CITIES` constant holds the 40 README cities
- [x] Fuzzy matching with rapidfuzz after normalisation (case-folding, curly vs straight apostrophes, whitespace); returns the matched name only at a score of 80 or more
- [x] Market records include `city_raw` (always), `city_matched` (or null) and the match score
- [x] An unreadable title plate leaves both city fields null with a warning, without failing the image
- [x] `--debug-dir` overlay shows the title-plate box and the recognised and matched city
- [x] Ground truth holds the expected city for every market-screen test image
- [x] Smoke test asserts `city_matched` against ground truth for every market-screen test image
- [x] Seam B unit tests (no engine): exact match, OCR-noise match, below-threshold → null, curly-apostrophe "St. George’s" vs straight apostrophe, empty input

## Comments

**2026-11-29 — implemented** on `docs/screenshot-ocr-prototype-spec`. `city_matched` is correct on all 8 market-screen test images with `rapidocr`, `tessdata_best` and `tessdata_fast`; every engine reads the name exactly (score 100).

- `validation`: `CITIES` (the 40 README cities), `MATCH_THRESHOLD = 80`, `normalise` (case-folding, ’ ‘ ` → ', whitespace collapsed) and `match_name` / `match_city`. These return a `NameMatch(matched, score)`, scored with rapidfuzz `fuzz.ratio` via `process.extractOne`. The threshold is checked on the exact score, and the output carries it rounded to one decimal. Empty input gives `NameMatch(None, None)`. `match_name` takes any name list, so items (05) can reuse it. The classifier now uses the same `normalise`.
- `screens.market.find_title_plate`: in the top quarter / left three quarters of the screen, the white lettering (HSV S ≤ 70, V ≥ 190) is split into connected components. Glyph-sized blobs are chained left to right on one line, at most 1.2 line heights apart, and the topmost chain that starts within 8% of the width from the left edge is the plate. The speech bubble is one huge blob and drops out. The gold "?" icon isn't white, which ends the chain, and the white stat numbers on the right are too far away to join it. `read_title_plate` pads the box by a third of its height and calls `read_line` with a letters/space/period/apostrophe allowlist.
- Pipeline: on purchase and sell screens, plate search counts toward `segment` and the read toward `ocr`. If the plate isn't found or the read is empty, the city fields stay null and a warning is added. If the read matches no city at 80 or more, `city_raw` and the score are kept and a warning is added.
- Debug: the plate box with `city: '<raw>' -> <matched>`, green when matched, orange when not.
- Tests: Seam B (`tests/test_validation.py`): an exact match, an OCR misread, exactly 80 ("Ed" → Edo), 75 → null, apostrophe style / case / whitespace, empty input, and the 40-city list. Seam A: `city_matched` against ground truth for every market image and engine, and a header painted over → null city with a warning and no error.
- Code review (Standards + Spec) applied: the score was rounded before the threshold check (79.95 passed), which is fixed; there is one shared `normalise`; `MARKET_SCREENS` is a constant in `models`; plus docstrings and a rename. Not changed:
  - The search window is a fixed fraction of the screen ("in the region where it's expected"). The box itself comes from the detected glyphs. The text is detected, not the plate's dark background or edges. The lettering is the most distinctive feature and works at all three widths.
  - Rescaling crops to a target text height belongs to the shared preprocess step in 05.
- Timings on Windows: plate search about 5 ms; the read takes about 35 ms with rapidocr, 8–30 ms with tessdata_best and 4–9 ms with tessdata_fast.
