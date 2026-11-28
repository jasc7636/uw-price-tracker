# 05 — Market item cards: name, price, %, weight, partial

**What to build:** Purchase and Sell records list every readable item card with item name (raw, matched and score against the 20 hardcoded `ITEMS`), price, price percentage, weight, a `partial` flag and per-field confidence.
- Cards are found by colour and contour at any scale or margin, including grids that end with a single card.
- Each card's text area is located relative to the card, rescaled by the shared preprocessing step, and read with `read_block`.
- Lines are parsed by fuzzy label anchoring (Price/Profit/Weight), using a tolerant number regex with O→0 and l→1 fixes only inside numbers, and falling back to line order. Profit lines are discarded.
- Cards cut off by the header or footer are reported with whatever fields are readable and marked partial. A card is dropped only if neither name nor price is readable.

See the spec ("Market screen" stories 22–29, "Partial cards" stories 34–37; Modules → screens.market, preprocess, parsing).

**Blocked by:** 02 — Screen classification

**Status:** ready-for-agent

- [ ] `ITEMS` constant with the 20 goods (Agate, Alcohol, Bananas, Carpets, Cloth, Diamonds, Dye, Firearms, Fish, Gold, Leather, Meat, Medicine, Paper, Peanuts, Pearls, Porcelain, Tea Leaves, Tin, Tobacco), each with `weight` and `base_price` unset
- [ ] Card detection works on all market test images (1080/888/592 px), including the Manila grid with a single last card
- [ ] Shared preprocessing rescales crops to a target text height derived from the card height, and pads them
- [ ] Each card reports `item_raw`, `item_matched` (score of 80 or more, otherwise null), score, `price`, `price_pct`, `weight`, `partial` and per-field confidence; unreadable fields are null
- [ ] Parsing tolerates misread labels, digit lookalikes inside numbers and malformed percentages; falls back to line order when labels are unreadable; discards Profit lines on the Sell tab
- [ ] Cards touching the header/footer are marked partial; a card is dropped only if both name and price are unreadable; no names are inferred from other fields
- [ ] `segment` and `ocr` timings include card work
- [ ] `--debug-dir` overlay draws card boxes (green = complete, orange = partial), the text-area crop, and the recognised values
- [ ] Ground truth holds the expected cards (item, price, pct, weight, partial) for every market-screen test image
- [ ] Seam B unit tests (no engine): complete Purchase card, Sell card with Profit, "Prlce"/"Welght", O/0 and l/1 in numbers, `(102%` and `102 %`, line-order fallback, partial card without name, partial card without price, below-threshold item name
