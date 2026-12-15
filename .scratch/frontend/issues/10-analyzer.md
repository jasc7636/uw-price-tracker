# 10 — Analyzer

**What to build:** Members plan trips in two ways. "Best routes" ranks routes from anywhere for their ship's capacity. "Next move" works from the city they're in, with the goods already on board. Each route shows what to sell and buy at every stop, and every price in it leads to its source. The ship's details are remembered and the inputs can be shared as a link. See the spec, `.scratch/frontend/spec.md`, section "Pages → Analyzer".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** ready-for-agent

- [ ] **`/routes` has two tabs:**
  - **Best routes:** capacity (required), legs 1–5 (default 2), and "Limit purchases by stock" (default on, under More options).
  - **Next move:** start city (required), capacity, goods on board as good + quantity rows (at most 8 different goods), and legs (default 1).
- [ ] **Next move** shows a live weight total from the item weights against capacity, flagged and blocking the request when over.
- [ ] **The inputs** are kept in the query string, so a link reproduces the result.
- [ ] **Remembered:** capacity, the last start city and the goods on board are kept in local storage and prefilled.
- [ ] **Requests:** `GET /routes` with `capacity`, `legs`, `use_stock`, and for Next move `from` and repeated `items=<good>:<qty>`. A 422 is shown on the matching input.
- [ ] **Route cards** show rank, net gain, gain per capacity, each stop as "Sell …, then buy …" with quantity × price = amount, and the route's warnings.
- [ ] **Show more:** the first 10 routes, then Show more raises the limit up to 50.
- [ ] **Lineage:** every trade price opens the source sheet for that (city, good), matched against `GET /prices`.
- [ ] Empty results explain why, e.g. no prices yet this cycle.
- [ ] The fake backend answers `/routes` from its prices with deterministic routes, and validates capacity and items.
- [ ] **Tests at the frontend seam cover:**
  - each tab building the right query
  - URL round-trip
  - the remembered ship
  - the over-capacity flag
  - Show more
  - a trade price opening its source
