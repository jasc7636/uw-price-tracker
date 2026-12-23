# Spec: Calculation modes for routes

Status: ready-for-agent

## Problem Statement

The analyzer offers only two ways to treat a city's stock. It either limits each purchase by the current stock, or it ignores stock. Neither matches two ways members really play:

- **Current stock is counted too generously.** A route that comes back to a city may buy that city's full current stock again on every visit. In the game, what the first visit bought is gone. A long route that sails back and forth between two cities then promises far more goods than are for sale.
- **There is no way to plan with restock tickets.** A member who uses a restock ticket at each city can buy up to the city's full stock every time. The analyzer can't show what such a trip would gain.

The form adds to the problem:

- The stock choice is a checkbox labelled "Limit purchases by stock". It's hidden under "More options" and offered on "Best routes" only. "Next move" always uses the current stock.
- Sailings stop at 5, which is short for a whole evening's trip.
- The device remembers the ship's capacity, start city and goods on board and fills them in again. That makes the form behave differently from one device to the next, and the address alone doesn't explain what is on screen.

## Solution

Routes are found in one of three **calculation modes**, which the member picks on both tabs of the analyzer:

- **No stock limit:** stock is not checked, and only the ship's capacity limits a purchase. The form warns that the cities may not have that much for sale.
- **Current stock** (default): a purchase is limited by the stock last seen in the city. When a route comes back to a city, it can only buy what is left after its earlier visits.
- **Restocked:** a purchase is limited by the highest stock seen in the city this cycle, at every visit, as if a restock ticket were used each time.

Routes may now have up to **10 sailings**, chosen with a number box with − and + buttons.

The form loses "More options", and its fields wrap to fit the screen.

Nothing about the ship is remembered on the device any more. The whole question is kept in the page address instead: tab, start city, capacity, sailings, mode and goods on board. Each question asked:
- can be shared as a link
- is one entry in the browser history, so Back and Forward step through earlier questions

Switching tabs keeps the capacity and the mode.

## User Stories

1. As an alliance member, I want to choose a calculation mode for my routes, so that the routes match how I plan to buy.
2. As an alliance member, I want "Current stock" to be the default mode, so that routes are realistic without my having to choose.
3. As an alliance member, I want routes in "Current stock" mode to buy no more in a city than its stock last seen, so that I'm not sent for goods that aren't there.
4. As an alliance member, I want a route that comes back to a city to buy only what its earlier visits left, so that a back-and-forth route doesn't promise the same goods twice.
5. As an alliance member, I want what I sell in a city not to count as new stock to buy there, so that routes don't buy back goods the city never sells.
6. As an alliance member, I want stock bought in one city never to affect what another city has, so that each city's stock is counted on its own.
7. As an alliance member, I want a "Restocked" mode that buys up to the highest stock seen this cycle at every visit, so that I can plan a trip on which I use a restock ticket at each city.
8. As an alliance member, I want "Restocked" mode to restock at every visit, including repeat visits, so that the plan matches using a ticket each time I'm in port.
9. As an alliance member, I want a good whose highest stock this cycle is 0 not to be bought in "Restocked" mode, so that routes don't count on goods that were never seen for sale.
10. As an alliance member, I want a "No stock limit" mode that fills the hold as far as capacity allows, so that I can see the best possible trade when stock doesn't matter to me.
11. As an alliance member, I want a warning when I pick "No stock limit", so that I know the cities may not have that much for sale.
12. As an alliance member, I want goods never to be bought in a city where no stock is known for them, in every mode, so that routes only buy what a city is known to sell.
13. As an alliance member, I want goods to be sold into any city with a price for them, in every mode, so that the modes only change what I can buy.
14. As an alliance member, I want each mode explained in one line under the control, so that I understand what I picked without leaving the page.
15. As an alliance member, I want the control labelled "Calculation mode", and its options "No stock limit", "Current stock" and "Restocked", so that each option says plainly what it does.
16. As an alliance member, I want the calculation mode on "Next move" as well as "Best routes", so that I can plan my next sailing with restock tickets too.
17. As an alliance member, I want routes to be ranked by net gain in every mode, and to be the best routes in "No stock limit" and "Restocked" mode, so that the first route is the best one I'm shown. In "Current stock" mode the routes are found by a faster search that need not find the best ones.
18. As an alliance member, I want routes of up to 10 sailings, so that I can plan a long trip at once.
19. As an alliance member, I want to set sailings with − and + buttons around a number, so that I can change it with one tap on a phone.
20. As an alliance member, I want to type the number of sailings, so that I can jump straight to the number I want.
21. As an alliance member, I want the − button disabled at 1 and the + button disabled at 10, so that I can see where the limits are.
22. As an alliance member, I want a number of sailings outside 1–10 brought back into range when I leave the field or ask for routes, so that I never get stuck on an error for it.
23. As an alliance member, I want an empty number of sailings to go back to the tab's default, so that clearing the field does no harm.
24. As an alliance member, I want the arrow keys to step the number of sailings, so that the box works like any number field on a computer.
25. As an alliance member using a screen reader, I want the − and + buttons named "Fewer sailings" and "More sailings", so that I know what they do.
26. As an alliance member, I want "Best routes" to start with 2 sailings and "Next move" with 1, as before, so that the defaults don't change under me.
27. As an alliance member, I want every option visible on the form without opening "More options", so that I don't miss a setting that changes my routes.
28. As an alliance member on a phone, I want the form's fields to wrap when they don't fit side by side, so that nothing is squeezed.
29. As an alliance member on a wide screen, I want all of "Next move"'s fields on one row when they fit, so that the form stays compact.
30. As an alliance member, I want the address to hold my whole question, including the calculation mode, so that a link I share shows the same routes.
31. As an alliance member, I want a link without a mode to use "Current stock", so that short links work.
32. As an alliance member, I want a link with a mode that means nothing to fall back to "Current stock", so that a broken link still opens.
33. As an alliance member, I want each question I ask to be one entry in the browser history, so that Back and Forward step through my earlier questions.
34. As an alliance member, I want what I typed but did not ask about to stay out of the address, so that the address always matches the routes on screen.
35. As an alliance member, I want nothing about my ship stored on my device, so that the page shows only what its address says.
36. As an alliance member opening the analyzer without a question, I want an empty form with the default sailings and "Current stock", so that I start fresh.
37. As an alliance member, I want my capacity and calculation mode to carry over when I switch tabs, so that I don't type them again.
38. As an alliance member, I want sailings to go back to the new tab's default when I switch tabs, so that each tab starts with its usual length.
39. As an alliance member, I want what an older version of the app left on my device about my ship to be removed, so that no stale data stays behind.
40. As an alliance member, I want the "No routes" explanation to fit the mode I picked, so that I know whether stock or prices are the reason.
41. As an alliance member, I want routes of 10 sailings to come back quickly, so that the analyzer stays pleasant to use. In "Current stock" mode, routes sail no further once a second of searching has passed.
42. As a developer of an API client, I want `stock=ignore|current|restock` on `GET /routes`, so that I can ask for each mode.
43. As a developer of an API client, I want a `stock` value outside the three to be refused with 400, so that a typo doesn't quietly change the routes.
44. As a developer of an API client, I want `legs` up to 10 and anything above refused with 400, so that the limit is clear.
45. As a developer of an API client, I want the API description to explain each mode, so that I know what the routes assume.
46. As an alliance member working on the app, I want the fake backend to follow the same three modes, so that the app behaves the same without the server.

## Implementation Decisions

### API contract
- **`use_stock` is removed from `GET /routes`.** In its place comes the query parameter `stock`, a string enum with the values `ignore`, `current` and `restock`. The default is `current`.
  - Any other value is a 400.
  - An old `use_stock` is ignored like any unknown parameter. It is not translated or refused specially.
- **`legs`** now allows 1–10, with the default still 1. `limit` is unchanged at 1–50.
- **`searched_legs`** is added to the answer, required: how many sailings the routes were searched for. It is `legs` unless the time limit in current mode cut the search short.
- **The operation's description** explains the three modes:
  - the shared rule that a good is bought only where its stock is known
  - subtracting stock in `current` mode
  - in `restock` mode, a purchase is limited by `max_stock`, which is the highest stock seen this cycle and not necessarily the city's real maximum
- The generated server code and the frontend's API types are regenerated from the contract.

### Route engine
- **The request's stock flag becomes a mode:** ignore, current or restock.
- **The purchase limit per (city, good) depends on the mode.** A price without a known stock is never a buy offer in any mode.

  | Mode | Most units bought on a visit |
  |---|---|
  | Ignore | No limit besides capacity |
  | Current | The current stock, less what this route already bought of that good in that city. 0 buys nothing |
  | Restock | The max stock at every visit, with nothing subtracted. 0 buys nothing |

- **Subtracting in current mode:**
  - It covers only purchases made earlier on the same route, in the same city, of the same good.
  - Sales add nothing.
  - Cities don't affect each other.
- **Each sailing's hold is still filled greedily** by gain per unit of weight. A visit doesn't hold anything back for a later visit to the same city.
- **Ignore and restock modes stay exact,** with today's cached values per state.
- **Current mode is not exact.** A sailing's gain depends on the route's history, and an exact search using the non-subtracting values as an upper bound took over 20 s at 10 sailings on the speed test's market: one visit buys a city out, so the bound promises about twice what real routes gain, and there are vast numbers of near-equal city orders. Instead:
  - the search goes sailing by sailing; after each, it goes on only from the 1000 beginnings with the highest bound (real gain so far plus a ceiling on the rest: its non-subtracting value, with a fraction of the last good that fits), each with the 2 states of goods on board that promise most
  - each route's real gain is worked out from its own purchases, and routes come out ranked by it, each sequence of cities once
  - compared with the exact search on full markets, the routes mostly lost nothing; at 8 to 10 sailings they lost under 1 % of the gain at a rank on average, and at worst 7 % in one case
- **Time limit in current mode:** after each sailing, once a second has passed on the server's clock since the search began, routes sail no further, and the routes found so far are the answer. They may have fewer sailings than asked for. Ignore and restock modes have no time limit.
- **The rule on weightless goods** respects the mode. A good of unknown weight only counts as "worth buying" on a sailing if the mode allows buying it there.

### HTTP handler
- **Parses `stock`** and refuses unknown values with a 400 that names the allowed ones.
- **The maximum of `legs` is 10.**
- **The route search in current mode gets a time limit of 1 s,** measured on the server's clock. No cancellation is added.

### Frontend: the analyzer
- **The calculation mode is part of the question**, alongside start city, capacity, sailings and goods on board.
- **The address** stores the mode as `stock=ignore` or `stock=restock`, on both tabs. `current` is left out as the default.
  - An unknown value, or none at all, reads as `current`.
  - `use_stock` in an address is not read.
  - The address changes only when a question is submitted, and each submit is one history entry, as today.
- **Device memory of the ship is removed.**
  - The analyzer no longer reads or writes the stored ship.
  - On load, the app removes the stored ship key once, if present.
  - An address without a question gives an empty form with the tab's default sailings and Current stock.
- **Switching tabs**:
  - carries over the capacity and the calculation mode of the tab being left, whether submitted or only typed
  - resets sailings to the new tab's default
  - leaves out the start city and goods on board, which belong to Next move only
- **The maximum number of sailings is 10.** Defaults stay at 2 for Best routes and 1 for Next move. A link's `legs` outside 1–10 falls back to the tab's default.

### Frontend: the form
- **"More options" and the "Limit purchases by stock" checkbox are removed.**
- **The field area becomes a wrapping flex row** instead of a 3-column grid.
  - Text and choice fields (Start city, Capacity) grow and shrink with a minimum width of about 14rem.
  - The sailings number box and the mode control keep their natural width.
  - The goods on board stay below the field area on Next move.
- **"Sailings, at most" becomes a number stepper**, a new reusable field component next to the existing ones: a numeric input between a − button and a + button.
  - The range is 1–10.
  - The buttons step by 1 and are disabled at the limits. Their accessible names are "Fewer sailings" and "More sailings".
  - The input takes digits only and brings up the numeric keypad.
  - ↑ and ↓ step the value.
  - While typing, any digits are allowed. When the field loses focus or the form is submitted, the value is clamped to 1–10, and an empty value becomes the tab's default.
  - The field never shows an error.
- **"Calculation mode" is a segmented control** using the existing segmented field, on both tabs. Its options are "No stock limit", "Current stock" and "Restocked", and the default is "Current stock". One line under it describes the selected mode:
  - **No stock limit**, shown in the theme's warning colour: "Stock is not checked: the cities may not have this much for sale."
  - **Current stock:** "At most the stock last seen, less what this route already bought there."
  - **Restocked:** "Up to the highest stock seen this cycle, as if you used a restock ticket at every visit."
- **The warning shows on the form only.** Route cards don't repeat it.

### Frontend: results
- **The "No routes" explanation for "no trade gains anything"** names what limits buying in each mode:
  - No stock limit: goods a city is known to *sell*
  - Current stock: goods a city is known to *have in stock*
  - Restocked: goods a city has *stocked this cycle*
- **Routes cut short by the time limit say so.** When `searched_legs` is below the sailings asked for, a line in the warning colour above the routes reads "The search took too long and stopped early: these routes have at most *n* sailings, not the *m* asked for."

### Fake backend
- **The fake `/routes` follows the contract.** It takes `stock` with the three values and refuses anything else with a 400, and `legs` goes up to 10.
- **It applies the same purchase limits:** current stock less earlier purchases on the route, max stock at every visit, or capacity only. Goods of unknown stock are never bought.
- **Its search may stay simpler than the server's**, as before.

### Documentation
- The server and frontend READMEs describe the three modes, the 10-sailing maximum, and that the ship is no longer remembered on the device.

## Testing Decisions

- **Good tests check behaviour through the public seam only:**
  - on the server, the routes a request returns and the statuses it gets
  - in the frontend, what a member sees and does, and the requests the app sends

  Tests don't reach into the search's caches, bounds or state indexes, so the engine can be reworked without changing them. No new seams are introduced.

- **Server: `GET /routes` through the app test harness.** The prior art is the existing route tests that process OCR results into prices and then ask for routes, e.g. the stock-limit test, the known-stock test and the goods-on-board test. New and changed cases:
  - **`stock=current`, the default:**
    - a route that comes back to a city buys only what is left of its current stock
    - a good bought out on the first visit isn't bought again
    - selling into a city doesn't add to what can be bought there
  - **`stock=restock`:**
    - each visit buys up to the max stock, including repeat visits
    - a max stock of 0 buys nothing
  - **`stock=ignore`:** buys as much as fits, also sold-out goods. This replaces today's `use_stock=false` cases.
  - **In every mode,** goods with unknown stock are never bought.
  - **Ranking:** routes come out ranked by net gain in current mode, where subtracting changes which route is best.
  - **Time limit:** with a clock that moves on a second at every reading, current mode answers with the routes of the first sailing only; restock mode isn't limited.
  - **Invalid parameters:** a `stock` value outside the three is a 400, `legs=11` is a 400, and `legs=10` is accepted.
  - **The existing speed test over every city and good** is widened to 10 legs and run in all three modes. Its time limit is tightened to **1 s** per request. Its checks on ranking, route count and stop count, now up to 11 stops, stay.
- **Frontend: the `/routes` page, rendered against the fake backend.** The prior art is the existing analyzer tests, which drive the form with user events and check the queries sent and the address. New and changed cases:
  - both tabs show "Calculation mode" with "Current stock" selected, and send `stock=current`
  - picking a mode sends its value and puts it in the address, except `current`
  - the warning line appears only for "No stock limit"
  - a link with `stock=restock` reproduces its mode and routes
  - a link with an unknown `stock`, or with `use_stock=false`, opens with Current stock
  - the stepper: − and + change sailings, the buttons are disabled at 1 and 10, typed values are clamped on blur and on submit, an empty value returns to the default, and the arrow keys step
  - switching tabs carries over capacity and mode and resets sailings
  - nothing is written to local storage, and a stored ship from an older version is removed and not used to fill the form
  - the "No routes" wording follows the mode
  - the old tests about the remembered ship and "More options" are removed
- **Fake backend: its `/routes` handler.** The prior art is the existing fake-backend tests of `/routes`, covering filling the hold by stock and unknown stock. They are extended to the three modes, the 400 for a bad `stock`, and `legs` up to 10.

## Out of Scope

- **Cancellation, a time limit in ignore and restock modes, or a committed benchmark for the route search.** The committed speed test with its 1 s bound guards those modes.
- **Lowering the 10-sailing maximum** depending on the measurement. The maximum is 10.
- **Planning how to spend restock tickets**, e.g. using one only at some cities or only on repeat visits. Restocked mode assumes a ticket at every visit.
- **Holding stock back on an early visit** for a later, more profitable one.
- **Estimating a city's real maximum stock.** Restocked mode uses the highest stock seen this cycle.
- **Translating old links** that carry `use_stock`.
- **Showing the mode's warning on route cards.**
- **Updating the address while the member types**, before submitting.

## Further Notes

- **After the change, a one-time measurement** is run and reported, then deleted without being committed. It covers:
  - a full market of every city with every good
  - several random price sets
  - all three modes
  - 1–10 sailings
  - with and without 8 goods on board
  - limits 10 and 50

  A measurement made before this change, on today's engine, showed about 5 ms for Best routes and at most about 80 ms with 8 goods on board at 10 sailings. Current-stock mode is the one at risk, because its bounds are no longer exact.
- **Current mode gave up exactness during ticket 03,** when the exact search proved far too slow; the beam widths (1000 beginnings, 2 states each) and the time limit were chosen from a comparison with the exact search.
- **The decisions were made in a grilling session.** They replace two choices of the frontend spec's analyzer ticket: "Limit purchases by stock" on Best routes only, and remembering the ship on the device.
