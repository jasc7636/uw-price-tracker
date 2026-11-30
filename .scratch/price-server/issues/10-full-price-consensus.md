# 10 — Full price consensus

**What to build:** `GET /prices` gives the agreed answer for every (city, good): corrections first, stock from the newest reading, and pointers to the readings behind each value.
- **Price and percentage precedence:**
  1. the most recently edited admin-edited reading;
  2. otherwise, the most recently edited uploader-edited reading;
  3. otherwise, a confidence-weighted vote among the OCR readings over the (price, percentage) pair, weighted by the lower of each reading's price and percentage confidences. A tie goes to the pair captured most recently.
- **Stock:**
  - `current_stock` is the stock of the newest captured reading that has one, edited or not;
  - `max_stock` is the highest stock in the cycle, using edited values;
  - sold out means 0.
- **Sources:**
  - `price_source` is the winning edited reading, or the agreeing OCR reading with the highest confidence (on a tie, the newest);
  - `current_stock_source` and `max_stock_source` are the readings that set those values.
- `conflict`, `readings`, `captured_at` and `edited_by` per price, as in the contract.
- **Price cycles** follow `PRICE_RESET_TIMES_UTC`, including the 20:00 cycle that lasts until 08:00. `valid_until` is the next reset.
- **Output:** price CSV, including the source observation-id columns.
- **Alliance stats** in `GET /alliances`: cities with prices, prices, conflicts, observations this cycle, observations processing, last upload.

See the spec (stories 51–62, 63; Implementation Decisions → Price calculation).

**Blocked by:** 08 — Reviewing observations; 09 — Correcting and deleting observations

**Status:** ready-for-agent

- [ ] An admin edit beats an uploader edit beats any number of OCR readings. The newest edit wins within a level.
- [ ] The OCR vote follows the confidence weighting and tie rule.
- [ ] `current_stock` follows the newest captured reading even when an older reading was edited. `max_stock` uses edited values.
- [ ] All three sources point to the correct observation and reading, and are null when there's nothing to point to.
- [ ] Prices disappear at a reset without any write. The 20:00 cycle runs until 08:00 the next day.
- [ ] CSV output matches the contract.
- [ ] Alliance stats match the current cycle.
- [ ] Seam 1 tests use a controllable clock and prepared result documents to cover every rule above.
