# 05 — Leg labels: goods to buy and goods on board

**What to build:** Each arc of the route preview is labelled with what the hold carries on that sailing:

- **Goods to buy,** in the order the server lists them, so that buying them in that order, each time as many as fit, gives the route's quantities. Each has its quantity and price.
- **In Next move, goods already on board** that are still carried, set apart below.
- **An empty sailing** is dashed and says so.

Where there isn't room on the map, the labels move to a list under it. See the spec, `.scratch/route-preview/spec.md`, sections "Frontend: deriving each sailing" and "Frontend: the map".

**Blocked by:** 02 — Crate and coin on trade lines; 04 — Route preview dialog with the route's arcs

**Status:** done

- [x] **Goods to buy:**
  - a leg's label shows its leg number, then its stop's purchases in the order received, one per line: name, crate and quantity, coin and price
  - purchases are not re-sorted in the frontend
- [x] **Goods on board** (Next move only):
  - a leg lists the question's goods on board less what the stops up to its start sold, with what is left
  - they come after a thin divider, muted, with crate and quantity and no price
  - a good drops out of the legs after the stop that sells the last of it
- [x] **Empty legs:** a leg with nothing bought and nothing on board is drawn as a dashed arc labelled "Sailing empty". A leg carrying only goods on board is not empty.
- [x] **Where labels go:**
  - at the `full` and `small` detail levels, labels sit on the arcs at their midpoints
  - at `names` and `dots`, arcs show only the leg badge, and the labels are a numbered list under the map, in leg order
  - zooming switches between the two
- [x] The list of labels is always in the page for assistive technology. It is visually hidden while the labels are on the arcs, so screen readers hear each leg once and in order.
- [x] **Tests** on the rendered `/routes` page against the fake backend cover:
  - the order and content of the labels on both tabs
  - goods on board appearing and dropping out
  - "Sailing empty"
  - labels on the arcs in a desktop-sized frame, and in the list in a phone-sized frame, then on the arcs after zooming in
- [x] The frontend README mentions the route preview.

## Comments

- "Goods on board less what the stops sold" is not taken literally: a stop's sales of a good add up what was bought for that stop and what was on board before, so what was bought is subtracted first. Otherwise a good that is kept for a later stop would vanish as soon as the same good is bought and sold on the way.
