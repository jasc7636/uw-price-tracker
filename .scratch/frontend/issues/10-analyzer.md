# 10 — Analyzer

**What to build:** Members plan trips in two ways. "Best routes" ranks routes from anywhere for their ship's capacity. "Next move" works from the city they're in, with the goods already on board. Each route shows what to sell and buy at every stop, and every price in it leads to its source. The ship's details are remembered and the inputs can be shared as a link. See the spec, `.scratch/frontend/spec.md`, section "Pages → Analyzer".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** done

- [x] **`/routes` has two tabs:**
  - **Best routes:** capacity (required), legs 1–5 (default 2), and "Limit purchases by stock" (default on, under More options).
  - **Next move:** start city (required), capacity, goods on board as good + quantity rows (at most 8 different goods), and legs (default 1).
- [x] **Next move** shows a live weight total from the item weights against capacity, flagged and blocking the request when over.
- [x] **The inputs** are kept in the query string, so a link reproduces the result.
- [x] **Remembered:** capacity, the last start city and the goods on board are kept in local storage and prefilled.
- [x] **Requests:** `GET /routes` with `capacity`, `legs`, `use_stock`, and for Next move `from` and repeated `items=<good>:<qty>`. A 422 is shown on the matching input.
- [x] **Route cards** show rank, net gain, gain per capacity, each stop as "Sell …, then buy …" with quantity × price = amount, and the route's warnings.
- [x] **Show more:** the first 10 routes, then Show more raises the limit up to 50.
- [x] **Lineage:** every trade price opens the source sheet for that (city, good), matched against `GET /prices`.
- [x] Empty results explain why, e.g. no prices yet this cycle.
- [x] The fake backend answers `/routes` from its prices with deterministic routes, and validates capacity and items.
- [x] **Tests at the frontend seam cover:**
  - each tab building the right query
  - URL round-trip
  - the remembered ship
  - the over-capacity flag
  - Show more
  - a trade price opening its source

## Comments

**Done** in the commit "feat: the analyzer", review fixes included, on `feature/frontend`. Typecheck, style-token check, 321 tests and the build pass. The feature was also tried in a browser at phone and desktop width, against the fake backend; the review fixes only in tests. Not tried against the real server.

- **The address holds the question that was asked**, not every input while it is typed: inputs get there with "Find routes", so the address always matches the routes on the page. The ship is remembered while typing; legs and the stock option are not.
- **A shared link is taken as it is.** It isn't mixed with the remembered ship. The goods of a link replace the user's own only when the user changed them and asked with them.
- **"Limit purchases by stock"** is an option of "Best routes" only, as the ticket says. "Next move" always sends `use_stock=true`.
- **The fake backend** follows the rule of ticket 09, that goods with unknown stock are never bought. Its search is simpler than the server's, so its routes are not always the best ones.
- **A 422** names no field in the server's answer. It can only be about the goods on board, so it shows there.
