# 05 — Market item cards: name, price, %, weight, partial

**What to build:** Purchase and Sell records list every readable item card with item name (raw, matched and score against the 20 hardcoded `ITEMS`), price, price percentage, weight, a `partial` flag and per-field confidence.
- Cards are found by colour and contour at any scale or margin, including grids that end with a single card.
- Each card's text area is located relative to the card, rescaled by the shared preprocessing step, and read with `read_block`.
- Lines are parsed by fuzzy label anchoring (Price/Profit/Weight), using a tolerant number regex with O→0 and l→1 fixes only inside numbers, and falling back to line order. Profit lines are discarded.
- Cards cut off by the header or footer are reported with whatever fields are readable and marked partial. A card is dropped only if neither name nor price is readable.

See the spec ("Market screen" stories 22–29, "Partial cards" stories 34–37; Modules → screens.market, preprocess, parsing).

**Blocked by:** 02 — Screen classification

**Status:** resolved

- [x] `ITEMS` constant with the 20 goods (Agate, Alcohol, Bananas, Carpets, Cloth, Diamonds, Dye, Firearms, Fish, Gold, Leather, Meat, Medicine, Paper, Peanuts, Pearls, Porcelain, Tea Leaves, Tin, Tobacco), each with `weight` and `base_price` unset
- [x] Card detection works on all market test images (1080/888/592 px), including the Manila grid with a single last card
- [x] Shared preprocessing rescales crops to a target text height derived from the card height, and pads them
- [x] Each card reports `item_raw`, `item_matched` (score of 80 or more, otherwise null), score, `price`, `price_pct`, `weight`, `partial` and per-field confidence; unreadable fields are null
- [x] Parsing tolerates misread labels, digit lookalikes inside numbers and malformed percentages; falls back to line order when labels are unreadable; discards Profit lines on the Sell tab
- [x] Cards touching the header/footer are marked partial; a card is dropped only if both name and price are unreadable; no names are inferred from other fields
- [x] `segment` and `ocr` timings include card work
- [x] `--debug-dir` overlay draws card boxes (green = complete, orange = partial), the text-area crop, and the recognised values
- [x] Ground truth holds the expected cards (item, price, pct, weight, partial) for every market-screen test image
- [x] Seam B unit tests (no engine): complete Purchase card, Sell card with Profit, "Prlce"/"Welght", O/0 and l/1 in numbers, `(102%` and `102 %`, line-order fallback, partial card without name, partial card without price, below-threshold item name

## Comments

**2026-11-29 — implemented** on `docs/screenshot-ocr-prototype-spec`. On the 8 market test images (96 cards) with the scratch scorer: `rapidocr` reads every field right (96/96). `tessdata_best` gets 95/96 names, and `tessdata_fast` 95/96 names and 95/96 prices. Every miss is on the Cloth card cut off by the footer in `Screenshot_20250403-214939`. All engines find the right cards and partial flags on every image, and on a 1080 px screenshot shrunk to 592 px.

- `validation`: `ITEMS` (20 goods → `ItemInfo(weight=None, base_price=None)`, read-only mapping) and `match_item`, using the same 80 rule as cities.
- `screens.market.find_cards(image, footer_top)`:
  - **Detection:** a beige HSV mask is cut off at the footer, which is the top of the confirmed Purchase/Sell buttons. It is then closed, its holes filled (icon, lettering) and opened with a *vertical* kernel. The opening cuts thin horizontal bridges (the header rim, footer ornaments) but keeps the narrow strip beside the icon.
  - **Grid from uncut cards:** the width most boxes share is the card width, so the speech bubble drops out. Column edges and the uncut card height come from those cards.
  - **Pieces:** a card whose icon side is cut off by the header or hidden by the footer ornament is fitted to its column by its right edge.
  - **Partial:** a card shorter than 95 % of an uncut card is partial; slivers under 20 % are dropped.
  - **Text area:** right of the icon (39 % of the card width) and inside the frame.
  - Sizes are fractions of the card or image width, never screen positions.
- `preprocess.rescale_and_pad`: scales a crop so its glyph height (0.11 × uncut card height) becomes 32 px. It pads by **repeating the edge pixels**. A plain border would wrap clutter that the crop cuts into (frame ornaments, half lines) inside the crop. Tesseract's edge-blob clearing then misses it, and the cut-off Tin card read as nothing.
- `parsing.market_card_from_lines(lines, partial)` (Seam B):
  - Boxes are grouped into rows by vertical centre.
  - Labels are anchored fuzzily on the row's first 4–7 characters (≥ 70, so "Prlce1222" works). A row that reads at least as well as an item is a name: "Porce(lain)" scores 80 against "price".
  - Numeric tokens: O/o → 0 and l/I/| → 1, but never inside a word ("Toolbox", "Diam0nds"). A stray letter on one side ("e331") still counts as a number.
  - Profit rows are recognised by label, or by "+" / a decimal % / a lone % without parentheses, and dropped.
  - The name is the text row above the field rows that best matches an item. A badge speck read as "0" above the name is skipped.
  - Line-order fallback: the unlabelled numeric rows below the name are, in order, the price and the weight.
  - The weight takes the line's *last* number, because RapidOCR sometimes detects one line as two overlapping boxes ("Weight5" + "t 50").
  - A card is dropped only when both name and price are missing. Names are never inferred.
  - `item_raw` keeps the row as read; matching ignores words without letters ("Dye |" would score 75).
- Pipeline: card search, cropping and rescaling count toward `segment`, `read_block` toward `ocr`, and parsing toward neither. "no item cards found" is a warning.
- Debug: card boxes are green (complete), orange (partial) or red (dropped), labelled `name price (pct%) wWeight`, with the text-area crop as a thin cyan box.
- RapidOCR adapter: `Det.limit_type=min, limit_side_len=32`. By default it enlarges every input to a 736 px short side, which made a card take about 650 ms and read the thumbs-up badge as text that hid the name. A sweep over 32/320/480/640/736 showed 32 was both the fastest and the most accurate. This also applies to the popup's `read_block` (08).
- Ground truth: `cards` (item_matched, price, price_pct, weight, partial) for all 8 market images. **Please review:**
  - Names on cards cut off by the header, and price lines cut in half by the footer, are labelled `null`, since they can't be read from the image.
  - The thin card slivers at the very bottom of some screens aren't listed.
- Tests: 31 Seam B cases in `tests/test_parsing.py` plus `ITEMS`/`match_item` tests. Seam A asserts, per engine, the cards found in reading order with their partial flags against ground truth, and on a 592 px screen. Field values are left to the scoring script (06).
- Code review (Standards + Spec) applied:
  - "Diam0nds" was taken as a number row: with labels the name was lost, and without labels the values were invented.
  - Parse time was counted as `ocr`.
  - `market_card_from_lines` was restructured around a `_Layout`.
  - One `line` setting on `Overlay` instead of `thick`/`thin` flags; renames and docstrings.
  Not changed:
  - Partial is decided by card height, not by touching an edge. It is equivalent for header/footer cuts and doesn't need a header boundary. A card whose icon is hidden by an ornament but which has all its text isn't partial.
  - The extra lookalikes (o, I, |).
  - The shared "sort by centre, then group" shape in `parsing`/`market`.
  - A `%` on its own row is not joined to the price above it.
- Timings on Windows: card search ≈ 30 ms per image. OCR per card is ≈ 220 ms with rapidocr, 73 ms with tessdata_best and 32 ms with tessdata_fast.
