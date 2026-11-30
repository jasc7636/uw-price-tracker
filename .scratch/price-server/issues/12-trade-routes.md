# 12 — Trade routes

**What to build:** Members get the most profitable routes for their ship from the current prices.
- `GET /routes` as in the contract:
  - takes capacity, an optional start city, up to 5 legs, goods already on board as `<item>:<quantity>`, `use_stock` and `limit`;
  - ranks routes by `net_gain` and reports `gain_per_capacity`.
- At each stop the ship sells first, then buys for the next stop. At the last stop it only sells.
- Goods already on board count their full sale price as gain. Cargo left at the end counts as 0.
- Quantities are limited by free capacity (weights from the rules file) and, with `use_stock`, by the current stock in the buying city.
- **Warnings:**
  - unknown stock (quantity limited by capacity only);
  - conflicting prices;
  - goods with an unknown weight, which are left out of routes.
- Cargo on board weighing more than the capacity gives 422.

See the spec (stories 65–68; Implementation Decisions → Price calculation (routes)).

**Blocked by:** 10 — Full price consensus

**Status:** ready-for-agent

- [ ] Routes are ranked by net gain, and each stop lists its sells and buys with quantity, unit price and amount.
- [ ] Capacity and stock limits are respected, and `use_stock=false` ignores stock.
- [ ] Goods already on board can be sold at any stop and count as described.
- [ ] Porcelain (null weight) never appears in a route and causes a warning when it would have been relevant.
- [ ] Too much cargo on board gives 422.
- [ ] Results return quickly for 5 legs over 40 cities and 20 goods on the target VPS.
- [ ] Seam 1 tests cover a known best route on prepared prices, the stock limits, cargo on board, warnings and the 422.
