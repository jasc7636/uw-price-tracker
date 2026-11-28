# 04 — City name on market screens

**What to build:** Purchase and Sell records report which city they belong to. The city title plate at the top left of the header is found by colour and edges in the region where it's expected, and read with `read_line`. The text is fuzzy-matched against the hardcoded `CITIES` constant (the 40 cities from the README table, spelled "Nassau" and "St. George’s", including Athens and Santo Domingo). The record always carries `city_raw`, plus `city_matched` (the canonical name if the best score is at least 80, otherwise null) and the score. See the spec ("Market screen" stories 19–21; Implementation Decisions → Reference data, Fuzzy matching).

**Blocked by:** 02 — Screen classification

**Status:** ready-for-agent

- [ ] `CITIES` constant holds the 40 README cities
- [ ] Fuzzy matching with rapidfuzz after normalisation (case-folding, curly vs straight apostrophes, whitespace); returns the matched name only at a score of 80 or more
- [ ] Market records include `city_raw` (always), `city_matched` (or null) and the match score
- [ ] An unreadable title plate leaves both city fields null with a warning, without failing the image
- [ ] `--debug-dir` overlay shows the title-plate box and the recognised and matched city
- [ ] Ground truth holds the expected city for every market-screen test image
- [ ] Smoke test asserts `city_matched` against ground truth for every market-screen test image
- [ ] Seam B unit tests (no engine): exact match, OCR-noise match, below-threshold → null, curly-apostrophe "St. George’s" vs straight apostrophe, empty input
