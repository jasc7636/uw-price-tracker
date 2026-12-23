# 03 — Current stock subtracts what the route already bought

**What to build:** In "Current stock" mode, a route that comes back to a city can only buy what its earlier visits left of each good. Routes therefore stop promising the same goods twice. They are ranked by net gain, but found by a faster search that need not find the best ones, and they stop growing after a second of searching. See the spec, `.scratch/route-calculation-modes/spec.md`, section "Route engine".

**Blocked by:** 01 — Calculation mode replaces the stock checkbox; 02 — Up to 10 sailings, with a stepper

**Status:** done

- [x] **Subtracting:** in `current` mode, a visit buys at most the current stock minus what this route bought of that good in that city on earlier visits.
  - What remains of that is 0 or less buys nothing.
  - Sales add nothing to stock.
  - Cities don't affect each other.
- [x] **Filling the hold:** each sailing's hold is still filled greedily by gain per unit of weight. An early visit holds nothing back for a later one.
- [x] **Ranking in `current` mode** (changed from "exact ranking", see the comments):
  - The search goes sailing by sailing, and after each goes on only from the 1000 beginnings with the highest bound (real gain so far plus a ceiling on the rest: its non-subtracting value, with a fraction of the last good that fits), each with its 2 most promising states of goods on board.
  - Each route's real gain is worked out from its own purchases.
  - Routes come out ranked by their real net gain, and each sequence of cities appears once.
- [x] **Time limit in `current` mode:** after each sailing, once a second has passed on the server's clock since the search began, routes sail no further and the routes found so far are the answer.
- [x] **Other modes:** Ignore and Restock behave exactly as before, with the exact search and no time limit.
- [x] **Fake backend:** `/routes` subtracts earlier purchases in Current stock mode in the same way.
- [x] **Help line:** the "Current stock" line reads "At most the stock last seen, less what this route already bought there."
- [x] **Server tests at the `GET /routes` seam:**
  - a route back to a city buys only what is left
  - a good bought out on the first visit isn't bought again
  - selling into a city doesn't add to what can be bought there
  - a case where subtracting changes which route ranks first
  - the time limit, with a test clock that moves on a second at every reading
- [x] **Speed test:** the existing test still passes at 10 legs in all three modes with the 1 s limit.
- [x] **Fake backend tests:** subtracting on a repeat visit.
- [x] **READMEs:** the server README describes subtracting, the search in Current mode and its time limit.
- [x] **One-time timing run.** Run a timing test on the route search, report its numbers in this ticket's comments, then delete it without committing. It covers:
  - a made-up full market of all cities with every good
  - several random price sets
  - all three modes
  - 1–10 sailings
  - with and without 8 goods on board
  - limits 10 and 50

  Before this work, today's engine took about 5 ms for "Best routes", and at most about 80 ms with 8 goods on board at 10 sailings.

## Comments

**Done** in the commit "feat: current stock subtracts what the route already bought", on `main`.

**Why Current mode isn't exact.** The spec planned an exact best-first search, with the non-subtracting values as an upper bound. It is correct but far too slow. On the speed test's market, from Seville at capacity 5000, it took 0.56 s at 8 sailings, 3.4 s at 9 and 22.7 s at 10, and with 8 goods on board over a minute at 3. One visit buys a city out, so the bound promises about twice what real routes gain (880k against 413k), and the market has vast numbers of near-equal city orders. The search now goes leg by leg instead (a beam). The widths were chosen by comparing it with the exact search:

- **Without goods on board, against the exact search** (5 full markets: the speed test's and 4 random; capacities 1200 and 5000; start anywhere or Seville; 1–10 sailings): with 1000 beginnings, nothing is lost up to 4 sailings. At 8–10 sailings the best route lost 0.18 % on average and 7.1 % at worst (one case, on the speed test's formula market); the random markets lost at most 0.15 % at any rank.
- **At capacity 700000** losses are more frequent but shallow: with 1000 beginnings at 8–10 sailings, the best route lost 0.04 % on average and 0.8 % at worst, and any rank at most 2.2 %.
- **With goods on board** the exact search can't finish, so the beam was compared with a 2000-wide one: with 1000 beginnings, at most 0.4 % at any rank at capacity 5000, 1.6 % at 700000. Keeping more than 2 states of goods on board per beginning barely helped.

**Timing run** (deleted, not committed). 5 full markets of 40 cities × 20 goods (the speed test's and 4 random price sets), capacities 1200, 5000 and 700000, all three modes, 1–10 sailings, limits 10 and 50. "Best routes" had no goods on board and any start; with 8 goods on board the start was Seville. Slowest request in ms per number of sailings:

| | 1 | 2 | 4 | 6 | 8 | 10 |
|---|---|---|---|---|---|---|
| Ignore, Best routes | 9 | 6 | 6 | 6 | 14 | 6 |
| Restock, Best routes | 5 | 6 | 7 | 6 | 8 | 7 |
| Current, Best routes | 6 | 22 | 48 | 106 | 160 | 233 |
| Ignore, 8 goods on board | 15 | 35 | 47 | 61 | 75 | 112 |
| Restock, 8 goods on board | 10 | 43 | 51 | 61 | 76 | 91 |
| Current, 8 goods on board | 14 | 23 | 74 | 153 | 257 | 407 |

- At 10 sailings the medians were 4 ms (Ignore, Restock), 132 ms (Current), and with 8 goods on board 59, 63 and 192 ms.
- Current mode is slowest at capacity 700000 (407 ms), against 259 ms at 5000 and 192 ms at 1200.
- No request came near the 1 s time limit, so none was cut short.
- Limit 10 or 50 makes no real difference.

**Review fix:** pruning a beginning's plans used to happen before its route was finished, so a route that ends there could lose its best way of selling the goods on board (a test at `GET /routes` covers it). Now each beginning is finished with all its plans, then keeps the 2 that may gain most by sailing on.

**Follow-up:** the member is now told when routes were cut short. `GET /routes` answers with `searched_legs`, and the analyzer then shows "The search took too long and stopped early: these routes have at most *n* sailings, not the *m* asked for." The fake backend has no time limit and always answers with the `legs` asked for.
