# 11 — Coverage

**What to build:** Members see which cities and goods still have no price in the current cycle, so they know where to take screenshots next.
- `GET /coverage` returns a summary (cities total, with prices, without prices) and one entry per city:
  - number of prices, missing goods, conflicts, last capture time (of the newest reading with a stock, where the current stocks come from; the vote doesn't matter);
  - cities without prices first, then by fewest prices.
- CSV output as in the contract.
- `valid_until` is the next reset.

See the spec (story 64; Implementation Decisions → Modules (routes and coverage)).

**Blocked by:** 10 — Full price consensus

**Status:** done

- [x] All 40 cities appear, ordered as specified.
- [x] Missing goods and conflict counts agree with `GET /prices`.
- [x] CSV output matches the contract.
- [x] Coverage resets to "no prices" after a price reset without any write.
- [x] Seam 1 tests cover ordering, counts and the reset.
