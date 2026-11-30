# 11 — Coverage

**What to build:** Members see which cities and goods still have no price in the current cycle, so they know where to take screenshots next.
- `GET /coverage` returns a summary (cities total, with prices, without prices) and one entry per city:
  - number of prices, missing goods, conflicts, last capture time;
  - cities without prices first, then by fewest prices.
- CSV output as in the contract.
- `valid_until` is the next reset.

See the spec (story 64; Implementation Decisions → Modules (routes and coverage)).

**Blocked by:** 10 — Full price consensus

**Status:** ready-for-agent

- [ ] All 40 cities appear, ordered as specified.
- [ ] Missing goods and conflict counts agree with `GET /prices`.
- [ ] CSV output matches the contract.
- [ ] Coverage resets to "no prices" after a price reset without any write.
- [ ] Seam 1 tests cover ordering, counts and the reset.
