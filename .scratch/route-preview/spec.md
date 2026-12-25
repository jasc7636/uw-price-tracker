# Spec: Route preview on the map

Status: ready-for-agent

## Problem Statement

The analyzer lists routes as cards: a title of city names, the net gain, and for each stop what to sell and then what to buy. That is enough to check a route. It is not good to follow while playing:

- **The shape of the route can't be seen.** The cities of a long route, up to 10 sailings, are only a row of names. A member can't tell at a glance where the route goes, whether it doubles back, or which sailings are long.
- **Buying the right amounts is fiddly.** At every stop the member has to read each good's quantity off the card and type it into the game's market.
- **The order of the goods means something, but nobody knows that.** The server fills each sailing's hold greedily, best gain per unit of weight first, each good up to its limit. If a member buys the goods in that order, taking as many as fit each time, they end up with exactly the route's quantities without checking each one. But the API doesn't promise the order, and nothing shows it.
- **A trade line is hard to read.** It reads `Tobacco 120 × 412 = 49,440`, where quantity and price are two bare numbers that are easy to mix up.

## Solution

Every route card gets a **"Show on map"** button. It opens a large dialog with the world map and the route drawn on it:

- **Each sailing is an arc** from one stop to the next, with an arrowhead at its destination.
- **Each arc is labelled** with its leg number and, in buying order, the goods bought for it, with quantity and price. In Next move, goods already on board that are still carried on that sailing come after them.
- **The cities of the route are highlighted and named,** and the start city has a marker of its own. Every other city is a dimmed dot without a name.
- **The map opens fitted to the route.** Where there is not enough room for the labels on the arcs, as on a phone or when zoomed out, the arcs keep only their leg numbers, and the labels are listed under the map.

The API promises the buying order: each stop's purchases come in the order the hold was filled.

Trade lines on the route cards, and labels on the map, show quantity and price with symbols: a **crate** before the number of units, a **coin** before a price and before a total.

## User Stories

1. As an alliance member, I want a "Show on map" button on every route card, so that I can see any route I'm considering on the map.
2. As an alliance member, I want the button in the card's header next to the gains, so that I find it without scrolling through the trades.
3. As an alliance member on a phone, I want the button to shrink to its compass icon when the card is narrow, so that it doesn't crowd the header.
4. As an alliance member using a screen reader, I want the icon-only button still named "Show on map", so that I know what it does.
5. As an alliance member, I want the button on both "Best routes" and "Next move", so that I can preview routes on either tab.
6. As an alliance member, I want the preview to open in a large dialog over the route list, so that the map has room and my place in the list stays where it was.
7. As an alliance member on a phone, I want the dialog to fill the screen, so that the map is as large as possible.
8. As an alliance member, I want the dialog's header to show the route's rank, its cities and its net gain, so that I know which route I'm looking at.
9. As an alliance member, I want to close the dialog with its close button or Esc, so that I get back to the list quickly.
10. As a keyboard user, I want the focus to return to the button I opened the preview with, so that I can go on to the next route from there.
11. As an alliance member, I want each sailing drawn as an arc from one stop to the next, with an arrowhead at its destination, so that I see where the route goes and in which direction.
12. As an alliance member, I want the arcs curved to the same side of the direction of travel, so that sailing from A to B and back again gives two arcs I can tell apart.
13. As an alliance member, I want each arc to carry its leg number, so that I can follow the route in order.
14. As an alliance member, I want each arc's label to list the goods to buy for that sailing, so that I know what to buy at each stop without the card.
15. As an alliance member, I want the goods in each label in the order the hold was filled, best gain per weight first, so that buying them in that order, each time as many as fit, gives me the route's quantities.
16. As an alliance member, I want each good's quantity and price in the label, so that I can check that I got the right amount at the right price.
17. As an alliance member, I want the quantity marked with a crate and the price with a coin, so that I can't mix up the two numbers.
18. As an alliance member on "Next move", I want goods I already have on board and still carry on a sailing listed in that sailing's label, so that I see everything in my hold on that sailing.
19. As an alliance member on "Next move", I want goods already on board set apart below the goods to buy, muted and without a price, so that they don't get in the way of the buying order.
20. As an alliance member, I want a sailing with an empty hold drawn as a dashed arc labelled "Sailing empty", so that I know it is meant and not missing.
21. As an alliance member, I want the cities of the route highlighted and named, so that I find them at once.
22. As an alliance member, I want the start city marked differently from the other stops, so that I know where the route begins, even on a round trip.
23. As an alliance member using a screen reader, I want the start city announced as the start, so that I know where the route begins without seeing the map.
24. As an alliance member, I want the cities off the route shown as dimmed dots without names, so that I keep my bearings without being distracted.
25. As an alliance member, I want no price badges on the preview's map, so that the colours on the map are only about the route.
26. As an alliance member, I want the cities on the preview not to open anything when clicked, so that panning the map doesn't open things by accident.
27. As an alliance member, I want the preview to open fitted to the route with room around it, so that every stop and label is in view at once and as large as possible. Where the route is too long for that, I want to see the start city and as many of the first sailings as fit, because I sail those first.
28. As an alliance member, I want to pan and zoom the preview as on the Map page, so that I can look closer at a crowded part of the route.
29. As an alliance member, I want "Reset view" on the preview to return to the route's fitted view, so that I get back to the whole route and not to the whole world.
30. As an alliance member on a desktop, I want the labels on the arcs, so that I see the route and its cargo together.
31. As an alliance member on a phone, I want the arcs to keep only their leg numbers when the labels don't fit, and the labels listed under the map in leg order, so that the map stays readable and I can still read every sailing's cargo.
32. As an alliance member on a phone, I want zooming in far enough to bring the labels back onto the arcs, so that I can choose which way to read them.
33. As an alliance member using a screen reader, I want every leg's label available as text in leg order, so that I can follow the route without seeing the arcs.
34. As an alliance member, I want a preview of a route that is still listed to update when the routes reload, so that I never follow amounts the list has already changed.
35. As an alliance member, I want the preview to close when its route is no longer among the routes after a reload, such as after a price reset, so that I don't follow a route that no longer exists.
36. As a keyboard user, I want the focus to go to the route list when the preview closes because its route is gone, so that I'm not left nowhere.
37. As an alliance member, I want each trade line on the route cards to read as crate and quantity, coin and price, equals coin and total, so that I can't mistake the quantity for the price.
38. As an alliance member using a screen reader, I want a trade line read as "120 units at 412 each", so that the symbols don't get in the way.
39. As an alliance member, I want a card's "then buy" list in buying order too, so that the card and the map agree.
40. As a developer of an API client, I want the API description to say that each stop's purchases are in the order the hold was filled, best gain per weight first, and that buying each in turn up to the free hold gives the stated quantities, so that I can rely on the order.
41. As an alliance member working on the app, I want the fake backend to list purchases in the same order, so that the preview behaves the same without the server.

## Implementation Decisions

### API contract
- **The order of a stop's `buy` list becomes part of the contract.** The API description of a stop's purchases says:
  - they are in the order the hold was filled: best gain per unit of weight first, ties by the good's name
  - buying each good in turn, as many as fit in the free hold and the purchase limit allow, gives exactly the stated quantities
- The server already orders purchases this way, as does the fake backend, so neither changes its behaviour. The generated server code and the frontend's API types are regenerated if the description is part of them.
- **No new fields.** The preview is built from the existing route response, the question that was asked (for goods on board) and the frontend's known goods' weights. It doesn't recompute or re-sort the purchases.

### Frontend: deriving each sailing
- **A sailing (leg) runs from stop *i* to stop *i + 1*.** A route has at least 2 stops, so a preview always has at least one leg.
- **Bought goods of a leg** are stop *i*'s `buy` list, in the order received.
- **Goods on board of a leg** (Next move only): the question's goods on board, less what stops 0 through *i* sold of each. A good counts on a leg while some of it is left. Its quantity is what is left.
- **An empty leg** has no bought goods and no goods on board. It is possible: a stop may sell without buying, and the next stop then buys.
- This derivation is a small pure helper next to the analyzer's other view logic. It is tested through the rendered page, not on its own.

### Frontend: the map
- **The world map component is reused,** with its coastline, pan, zoom and zoom buttons. It gains a way to draw a route instead of price markers. The Map page's look and behaviour don't change.
- **City markers in the preview:**
  - the route's cities are highlighted and always named
  - the start city has its own marker style, and its accessible name says it is the start
  - all other cities are dimmed dots without names, whatever the detail level
  - no city shows a price badge, and no city opens anything when clicked
- **Arcs:**
  - each leg is a quadratic curve from its start city to its destination, always bent to the same side of the direction of travel, so that A → B and B → A don't overlap
  - an arrowhead ends at the destination's marker
  - the leg-number badge and the label sit at the arc's midpoint
  - an empty leg's arc is dashed
  - arcs are drawn in map units in the same coordinate space as the coastline, so they pan and zoom with it
  - colours come from the theme tokens
- **Labels** list, in order:
  - the leg number
  - the bought goods, one per line: name, crate and quantity, coin and price
  - in Next move, after a thin divider and muted: the goods on board, name with crate and quantity, no price
  - an empty leg reads "Sailing empty"
- **Where labels go** follows the map's existing detail levels:
  - at `full` and `small`, labels are drawn on the arcs
  - at `names` and `dots`, arcs show only the leg badge, and the labels appear as a numbered list under the map, in leg order
  - zooming changes between the two, as it already does for city names
  - the list of labels is always in the page for assistive technology, and visually hidden while labels are drawn on the arcs, so screen readers hear the legs once and in order
- **The view:**
  - the preview opens at the smallest view that contains every stop of the route, with a margin large enough that labels near the edge aren't cut off
  - it never zooms out past the map's edges or shows anything beyond them, as on the Map page. The margin is smaller for stops near an edge of the map.
  - where not every stop fits, as on a phone with a route from Buenos Aires to Edo, it shows the start city and as many of the first sailings as fit: stops are taken in route order, up to the first one that doesn't fit with those before it. The rest is reached by panning.
  - "Reset view" goes back to this fitted view, not to the whole map
  - panning and zooming are as on the Map page

### Frontend: the dialog
- **A new route-preview dialog** built on the same dialog primitive as the price source sheet. It is a large centred modal, about the whole screen on a phone.
- **Header:** the route's rank and cities, as on the card, its net gain, and a close button. There is no hint text.
- **Opening and closing:**
  - opened from the card's button
  - closed by the close button, Esc or a click outside
  - on close, focus returns to the opening button
- **Not in the address.** The open preview is component state of the results, like the open price. Back leaves the page as it does today.
- **Follows reloads.** The results reload at the price reset, after an alliance upload finishes, and on returning to the tab. The open preview is kept by the route's identity, its sequence of cities, which is the key the list already uses:
  - if a route with that identity is among the new routes, the preview shows it, with new quantities and order
  - if not, the dialog closes and focus moves to the route list
  - this mirrors how the open price follows reloaded prices
- **No previous/next.** To see another route, the member closes the dialog and uses that card's button.

### Frontend: route cards
- **"Show on map" button** in the card header next to the gains:
  - the compass icon and the text "Show on map"
  - on narrow cards only the icon, with the text kept as its accessible name and as a tooltip
- **Trade lines** change from `quantity × price = amount` to crate and quantity, coin and price, `=`, coin and amount.
  - The price stays the button that opens its source.
  - The accessible text reads "120 units at 412 each, 49,440".
- **A coin icon** is added to the icon set, next to the existing crate. The crate already marks a count of units next to stock in the price sheet.

### Server
- No behaviour change. A test pins the purchase order (see Testing Decisions).

### Documentation
- The frontend README mentions the route preview and the crate and coin symbols. The server README, or the API description, states the purchase order.

## Testing Decisions

- **Good tests check behaviour through the public seam only:**
  - in the frontend, what a member sees and does on the rendered app
  - on the server, what `GET /routes` returns

  They don't reach into arc geometry, the leg-derivation helper or the viewport maths, so these can be reworked freely. **No new seams are introduced.**
- **Frontend: the `/routes` page, rendered against the fake backend.** Prior art: the analyzer tests, which set a market and drive the form with user events, and the map tests, which set the map frame's size with the ResizeObserver stub and check which markers are in view, the detail level, and accessible names. Cases:
  - every route card has "Show on map", which opens a dialog named after the route, with its net gain
  - the dialog shows the route's cities highlighted and named, the start city announced as the start, and the other cities without names and without price badges
  - each leg's label lists, in the server's order, each bought good with crate and quantity, coin and price
  - in Next move, goods on board still carried on a leg come after the bought goods without a price, and disappear from the legs after the stop that sells them
  - a leg with an empty hold reads "Sailing empty"
  - with a desktop-sized frame the labels are on the arcs. With a phone-sized frame only the leg numbers are, and the labels are listed under the map in leg order. Zooming in brings them onto the arcs.
  - the preview opens with every stop of the route in view and zoomed in beyond the whole map for a regional route, and "Reset view" returns to that view after panning
  - with a phone-sized frame and a route too long for it, the preview opens with the start city and the first sailings that fit in view, also where leaving out an early stop would bring more of the later ones into view
  - closing by button and by Esc returns focus to the card's button
  - after a reload in which the route is still listed, the preview shows its new quantities
  - after a reload in which it isn't (e.g. the price reset), the dialog closes and focus is on the route list
  - trade lines on the cards show crate, quantity, coin, price and coin, total, and read as "… units at … each"
  - the existing analyzer test that checks the old `×` text is updated
- **Server: `GET /routes` through the app test harness.** Prior art: the existing route tests in the app package, which process OCR results into prices and then ask for routes. One new case:
  - at a stop where several goods are bought, they come in descending gain per weight, with ties by name
  - their quantities are what buying each in turn up to the free hold and its purchase limit gives
  - the market includes a good with the best gain per unit but not per weight, so that ordering by gain per unit fails the test
- **Fake backend.** It already orders purchases this way. Its existing `/routes` test gets a case asserting the order, so that the fake can't drift from the contract.

## Out of Scope

- **Stepping to the previous or next route inside the preview.** Close and open another instead.
- **The open preview in the address,** links that open a preview, and Back closing it. If wanted, this is a later change for both the preview and the price sheet together.
- **A hint about buying in order,** and any modelling of gold. The server doesn't consider whether the member can afford a full hold.
- **Where goods on board are sold.** The labels show only what is carried on each leg. Selling is on the card.
- **Sea lanes.** Arcs don't route around land, and no waypoint data is added.
- **Prices, gains, weights or hold fill in the labels,** beyond each bought good's quantity and price.
- **Clickable cities or price badges in the preview.**
- **Showing a route on the Map page.**
- **Re-sorting purchases in the frontend.** The order is the server's.

## Further Notes

- **Why the order works:** the server fills each sailing's hold greedily by gain per unit of weight, buying each good up to the smaller of its purchase limit and what fits in the free hold. Buying in the same order and taking as many as fit therefore gives the same quantities, as long as the game's market offers the same stock and the member's gold suffices.
  - In "Current stock" mode, a route that comes back to a city buys only what its earlier visits left. In the game, that stock is already gone too, so the order still gives the stated amounts.
- **Up to 10 sailings** are possible since the calculation-modes change, so a preview can have up to 10 arcs. This is the main reason labels move off the arcs when there is little room.
- **Working-tree note:** when this spec was written, the server's route engine and its tests had uncommitted changes for the calculation-modes ticket "a route back to a city buys only what is left". The new server test belongs next to those tests and is added once that ticket is in.
- **The decisions were made in a grilling session.**
