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

**Status:** done

- [x] Routes are ranked by net gain, and each stop lists its sells and buys with quantity, unit price and amount.
- [x] Capacity and stock limits are respected, and `use_stock=false` ignores stock.
- [x] Goods already on board can be sold at any stop and count as described.
- [x] Porcelain (null weight) never appears in a route and causes a warning when it would have been relevant.
- [x] Too much cargo on board gives 422.
- [x] Results return quickly for 5 legs over 40 cities and 20 goods on the target VPS.
- [x] Seam 1 tests cover a known best route on prepared prices, the stock limits, cargo on board, warnings and the 422.

## Comments

- Speed was measured locally, not on the VPS: 15–20 ms for 5 legs over 40 cities and 20 goods with 50 routes, about 90 ms with 8 goods on board. The Seam 1 test fails above 2 s.
- Goods bought at a stop are sold at the next stop; each sailing's hold is filled greedily by gain per weight, in whole units. The search is exact over the order of cities and the stop where each good on board is sold, and lists each sequence of cities once, at its best.
- Every stop buys or sells something, except a start city given as `from`, which may also trade nothing. Without `from`, the first stop must trade.
- A second visit to a city may buy its full stock again: the game's refill tokens restock a city.
- Open: more than 8 different goods on board that sell somewhere give `422`, a performance limit the contract doesn't list. Either add it to the contract or approximate beyond 8.
- Open: the contract says the ship buys "for the next stop" in `listRoutes` but "for later stops" in `RouteStop.buy`. The server follows "next stop", so cargo is never carried past a stop.
