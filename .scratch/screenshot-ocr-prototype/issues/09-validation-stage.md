# 09 — Validation stage

**What to build:** market cards and popup priced goods carry validation warnings that flag likely misreadings, without ever changing a value.
- Plausibility checks run now: positive integers, and a price percentage within a plausible range.
- Two checks against the hardcoded `ITEMS` table switch on automatically for any item once the user fills in its `weight` and `base_price`:
  - the card's weight must equal the item's weight;
  - the price must be within ±2% of base_price × price_pct / 100.

See the spec ("Validation" stories 43–48; Modules → validation).

**Blocked by:** 05 — Market item cards; 08 — Products Info popup

**Status:** ready-for-agent

- [ ] Validation runs on every market card and every popup priced good, after parsing
- [ ] Plausibility warnings for non-positive or implausible prices/weights and out-of-range percentages
- [ ] Weight check against `ITEMS` (market cards only), skipped while the item's weight is unset
- [ ] Price ≈ base_price × pct / 100 (±2%) check, skipped while the item's base_price is unset
- [ ] Checks only run when the item is matched (`item_matched` is not null)
- [ ] Validation adds field-specific warnings and never modifies any value
- [ ] The checks can use a table other than the hardcoded constant (so tests can supply their own)
- [ ] Seam B unit tests with a test-supplied table: consistent card (no warnings), wrong weight, price off by more than 2%, price within tolerance, unset table entries skip the checks, unmatched item skips the checks
