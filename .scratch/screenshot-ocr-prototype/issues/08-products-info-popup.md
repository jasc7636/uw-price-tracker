# 08 — Products Info popup

**What to build:** images classified as `products_info` produce a list of city rows.
- Each row has `city_raw`, `city_matched` and score (same 80-score rule as market screens), a `partial` flag, and a list of **priced** goods only: `item_raw`, `item_matched`, score, `price`, `price_pct` and per-field confidence.
- City cards inside the popup panel are found by colour and contour.
- Goods cells inside each city card are found generically by their highlight colour, so expanded cards with several rows of goods work too (no sample exists; built blind).
- "Specialties" cells and empty "Shareable goods" placeholders are skipped.
- Rows cut off by scrolling follow the same partial/drop rules as market cards.

See the spec ("Products Info popup" stories 38–42; Modules → screens.products_info).

**Blocked by:** 04 — City name on market screens; 05 — Market item cards; 06 — Scoring script

**Status:** ready-for-agent

- [ ] City cards detected in both popup test images, including rows cut off at the top and bottom
- [ ] City names read and fuzzy-matched with the same raw/matched/score rule
- [ ] Goods cells detected generically, with any number per city card
- [ ] Only priced cells are reported (e.g. Manila: Leather 214 (107%), Meat 96 (107%)); Specialties and Shareable-goods cells are skipped
- [ ] Partial rows are flagged; an entry is dropped only if both name and price are unreadable
- [ ] `--debug-dir` overlay draws city-card boxes, goods-cell boxes and recognised values
- [ ] Ground truth holds the expected city rows and priced goods for both popup test images
- [ ] Scorer extended to popup rows: city accuracy, priced-goods found/missed, item/price/pct accuracy
- [ ] Seam B unit tests (no engine): priced cell text, Specialties cell text, Shareable-goods placeholder text, priced cell with a noisy percentage
- [ ] The spec's "expanded cards untested" note remains true until a sample is added
