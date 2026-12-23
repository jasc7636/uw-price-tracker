# 03 — Purchase order in the API contract

**What to build:** The API promises the order of a stop's purchases. They come in the order the hold was filled, best gain per unit of weight first, with ties broken by the good's name. Buying each in turn, as many as the free hold and the purchase limit allow, gives exactly the stated quantities. The server and the fake backend already behave this way. This ticket writes the promise down and pins it with tests, so that the route preview's "buy in this order" can rely on it. See the spec, `.scratch/route-preview/spec.md`, sections "API contract" and "Testing Decisions".

**Blocked by:** Calculation-modes ticket 03 — Current stock subtracts what the route already bought (`.scratch/route-calculation-modes/issues/03-current-stock-subtracts.md`). Its uncommitted changes touch the route engine and the server's route tests, where the new test goes.

**Status:** ready-for-agent

- [ ] The API description of a stop's `buy` list states the order (best gain per weight first, ties by name) and the guarantee that buying each in turn up to the free hold and its purchase limit gives the stated quantities.
- [ ] Generated server code and frontend API types are regenerated if the description is part of them.
- [ ] A new server test of `GET /routes`, with several goods bought at one stop, checks that:
  - they come in descending gain per weight, ties by name
  - their quantities match buying each in turn up to the free hold and its limit
  - the market includes a good with the best gain per unit but not per weight
- [ ] The fake backend's `/routes` test gets a case asserting the same order.
- [ ] The route engine's own documentation, or the server README, states the order as a contract.
- [ ] No behaviour of the server or the fake backend changes.
