# 03 — Current stock subtracts what the route already bought

**What to build:** In "Current stock" mode, a route that comes back to a city can only buy what its earlier visits left of each good. Routes therefore stop promising the same goods twice, and they are still ranked exactly by net gain. See the spec, `.scratch/route-calculation-modes/spec.md`, section "Route engine".

**Blocked by:** 01 — Calculation mode replaces the stock checkbox; 02 — Up to 10 sailings, with a stepper

**Status:** ready-for-agent

- [ ] **Subtracting:** in `current` mode, a visit buys at most the current stock minus what this route bought of that good in that city on earlier visits.
  - What remains of that is 0 or less buys nothing.
  - Sales add nothing to stock.
  - Cities don't affect each other.
- [ ] **Filling the hold:** each sailing's hold is still filled greedily by gain per unit of weight. An early visit holds nothing back for a later one.
- [ ] **Exact ranking:** the search stays exact.
  - The non-subtracting values serve as an upper bound on what a route can still gain.
  - Each route's real gain is worked out from its own purchases.
  - Routes come out ranked by their real net gain, and each sequence of cities appears once.
- [ ] **Other modes:** Ignore and Restock behave exactly as before.
- [ ] **Fake backend:** `/routes` subtracts earlier purchases in Current stock mode in the same way.
- [ ] **Help line:** the "Current stock" line reads "At most the stock last seen, less what this route already bought there."
- [ ] **Server tests at the `GET /routes` seam:**
  - a route back to a city buys only what is left
  - a good bought out on the first visit isn't bought again
  - selling into a city doesn't add to what can be bought there
  - a case where subtracting changes which route ranks first
- [ ] **Speed test:** the existing test still passes at 10 legs in all three modes with the 1 s limit.
- [ ] **Fake backend tests:** subtracting on a repeat visit.
- [ ] **READMEs:** the server README describes subtracting.
- [ ] **One-time timing run.** Run a timing test on the route search, report its numbers in this ticket's comments, then delete it without committing. It covers:
  - a made-up full market of all cities with every good
  - several random price sets
  - all three modes
  - 1–10 sailings
  - with and without 8 goods on board
  - limits 10 and 50

  Before this work, today's engine took about 5 ms for "Best routes", and at most about 80 ms with 8 goods on board at 10 sailings.
