# 01 — Calculation mode replaces the stock checkbox

**What to build:** Members pick how routes treat a city's stock with a "Calculation mode", on both "Best routes" and "Next move". There are three modes:

- **No stock limit:** only capacity limits purchases.
- **Current stock** (default): purchases are limited by the stock last seen, as today.
- **Restocked:** purchases are limited by the highest stock seen this cycle, at every visit.

The checkbox under "More options" goes away, the mode becomes part of a shareable address, and the API takes the mode instead of `use_stock`. See the spec, `.scratch/route-calculation-modes/spec.md`.

In this ticket, Current stock keeps today's rule: a repeat visit may buy the full current stock again. Ticket 03 adds subtracting.

**Blocked by:** None — can start immediately.

**Status:** done

- [x] **API:**
  - `GET /routes` takes `stock` with the values `ignore`, `current` (default) and `restock`. Any other value is a 400.
  - `use_stock` is removed from the contract and ignored like any unknown parameter.
  - The operation's description explains the three modes, including that `max_stock` is the highest stock seen this cycle.
  - The generated server code and frontend types are regenerated.
- [x] **Buying rules:**
  - In every mode, a good is bought only where its stock is known.
  - Ignore buys as much as fits, also sold-out goods.
  - Restock buys up to `max_stock` at every visit, including repeat visits, with nothing subtracted. A max stock of 0 buys nothing.
  - Current buys up to `current_stock`, as today.
- [x] **Unknown weights:** the warning about a good of unknown weight being "worth buying" respects the mode's buying rule.
- [x] **Form:**
  - "More options" and the "Limit purchases by stock" checkbox are removed.
  - Both tabs show a segmented control labelled "Calculation mode" with "No stock limit", "Current stock" and "Restocked". "Current stock" is selected by default.
- [x] **Help line:** one line under the control describes the selected mode.
  - **No stock limit**, in the theme's warning colour: "Stock is not checked: the cities may not have this much for sale."
  - **Current stock:** "At most the stock last seen."
  - **Restocked:** "Up to the highest stock seen this cycle, as if you used a restock ticket at every visit."
- [x] **Layout:** the form's fields are a wrapping flex row instead of the 3-column grid.
  - Start city and Capacity grow and shrink, with a minimum width of about 14rem.
  - Sailings and Calculation mode keep their natural width.
  - The goods on board stay below the fields.
- [x] **Address:**
  - A submitted question stores `stock=ignore` or `stock=restock` on both tabs. `current` is left out.
  - An unknown or missing `stock` reads as Current stock.
  - `use_stock` in an address is not read.
- [x] **"No routes":** when nothing gains anything, the explanation names what limits buying in the selected mode:
  - goods a city is known to *sell*
  - goods it is known to *have in stock*
  - goods it has *stocked this cycle*
- [x] **Fake backend:** `/routes` takes `stock` with the same three rules and refuses other values with a 400.
- [x] **Server tests at the `GET /routes` seam:**
  - each mode's buying rule, including repeat visits in restock mode and a max stock of 0
  - unknown stock never bought in any mode
  - a bad `stock` is a 400
  - today's `use_stock=false` cases become `stock=ignore`
  - the existing speed test runs in all three modes, still at 5 legs and 2 s until ticket 02
- [x] **Frontend tests at the `/routes` page seam:**
  - the control on both tabs, with its default and the query it sends
  - the address round-trip for `stock=restock`
  - an unknown `stock` or `use_stock=false` link opens with Current stock
  - the warning line only for "No stock limit"
  - the "No routes" wording per mode
  - the "More options" tests are removed
- [x] **Fake backend tests:** the three modes and the 400.
- [x] **READMEs:** the server and frontend READMEs describe the three modes.

## Comments

**Done** in the commit "feat: calculation mode for routes instead of the stock checkbox", review fixes included, on `main`. Server tests, typecheck, style-token check and 416 frontend tests pass.

- The engine's mode is `routes.Mode` (`Current`, `Ignore`, `Restock`); its zero value, `Current`, is the default. The frontend type is `StockMode`, taken from the contract.
- Current stock still lets a repeat visit buy the full current stock (ticket 03 subtracts).
- The segmented control's styles changed for every use, Sailings included: it grows in height instead of overflowing when a label wraps on a phone.
- `setMarket()` takes an optional fourth value, the highest stock this cycle, so tests can give a max stock above the current one.
- Switching tabs still resets the mode to Current stock; carrying it over is ticket 04.
- Left from the review: the mode texts live in two tables (`MODES` in `RouteForm.tsx`, `BUYABLE` in `RouteResults.tsx`).
