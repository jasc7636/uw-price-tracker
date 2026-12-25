# 06 — The preview follows reloads

**What to build:** The route list reloads quietly at the price reset, after an alliance upload finishes, and when the member comes back to the tab. An open route preview then follows its route:

- **If the route is still listed,** the preview shows the route's new version.
- **If the route is gone,** the dialog closes.

This way the member never follows amounts that the list has already changed. See the spec, `.scratch/route-preview/spec.md`, section "Frontend: the dialog".

**Blocked by:** 04 — Route preview dialog with the route's arcs

**Status:** done

- [x] The open preview is kept by the route's identity, its sequence of cities, which is the key the route list already uses.
- [x] After a reload in which a route with that identity is still listed, the preview shows the new route: new rank, gain, quantities and order.
- [x] After a reload in which it isn't (e.g. the price reset), the dialog closes and focus moves to the route list.
- [x] The behaviour mirrors how an open price follows reloaded prices.
- [x] Tests on the rendered `/routes` page against the fake backend cover both cases: changed quantities after an upload-triggered reload, and closing after a reset.

## Comments

- After a price reset there is usually no route list any more, only a message why there are no routes, or that they could not be loaded. The focus then goes to that message.
