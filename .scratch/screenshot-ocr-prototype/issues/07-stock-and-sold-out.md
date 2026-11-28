# 07 — Stock and sold-out on the Purchase tab

**What to build:** Purchase-tab cards report how much stock is available. The dark icon square on the left of each card is located, and its bottom strip cropped.
- If the strip contains enough red-hue text, the card is reported as `sold_out = true` and `stock = 0`.
- Otherwise the strip is read with `read_line` and the allowlist `0123456789.KM`, and the value is parsed into an integer (45.812K → 45812, 19.83K → 19830).
- An unreadable strip gives `stock = null` with a warning.

On the Sell tab neither field is populated. See the spec ("Market screen" stories 30–33; Implementation Decisions → Stock / sold out).

**Blocked by:** 05 — Market item cards; 06 — Scoring script

**Status:** ready-for-agent

- [ ] Icon square and its bottom strip located relative to each card (no fixed fractions)
- [ ] Red-text detection sets `sold_out = true` and `stock = 0` (verified on the Boston "Sold out" cards)
- [ ] Otherwise `read_line` with allowlist `0123456789.KM`; K/M suffix parsed into an integer
- [ ] Unreadable strip → `stock = null` plus a warning; `sold_out = false`
- [ ] Sell-tab cards have `stock` and `sold_out` null
- [ ] `--debug-dir` overlay shows the strip box and the stock value or sold-out decision
- [ ] Ground truth holds stock and sold-out for every Purchase-tab card; the scorer reports them without changes
- [ ] Seam B unit tests (no engine): plain integers, K and M suffixes, decimals with trailing zeros dropped (19.83K), stray characters, empty input
