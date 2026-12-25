# 04 — Route preview dialog with the route's arcs

**What to build:** Every route card, on "Best routes" and "Next move", gets a "Show on map" button. It opens a large dialog with the world map showing the route:

- **The cities:** the route's cities are highlighted and named, and the start city has a marker of its own. All other cities are dimmed dots without names.
- **The arcs:** each sailing is a curved arc with an arrowhead and its leg number.
- **The view:** the map opens fitted to the route.

This is the tracer bullet of the preview. Arc labels with goods follow in ticket 05. See the spec, `.scratch/route-preview/spec.md`, sections "Frontend: the map", "Frontend: the dialog" and "Frontend: route cards".

**Blocked by:** 01 — Prefactor: a reusable map frame

**Status:** ready-for-agent

- [ ] **The button:**
  - every route card's header has a "Show on map" button with the compass icon, next to the gains
  - on narrow cards it shows only the icon, keeping "Show on map" as its accessible name and tooltip
- [ ] **The dialog:**
  - it is a large centred modal that fills the screen on a phone
  - it is named after the route
  - its header shows the rank, the cities and the net gain, plus a close button, and no hint text
- [ ] Close, Esc and a click outside close it, and focus returns to the button that opened it.
- [ ] The open preview is not in the address. Back leaves the page as before.
- [ ] **The cities:**
  - the route's cities are highlighted and named at every detail level
  - the start city has its own marker, and its accessible name says it is the start
  - all other cities are dimmed dots without names
  - no city shows a price badge, and clicking a city opens nothing
- [ ] **The arcs:**
  - each leg is an arc from its stop to the next, curved to the same side of the direction of travel, so that A → B and B → A don't overlap
  - each arc has an arrowhead at the destination's marker and a leg-number badge at its midpoint
  - arcs pan and zoom with the map, and their colours come from the theme
- [ ] **The view:**
  - the preview opens at the smallest view containing every stop, with a margin large enough for labels at the edges
  - it never zooms out past the map's edges, so the margin is smaller for stops near an edge
  - where not every stop fits, as on a phone with a route across the whole map, it shows the start city and as many of the first sailings as fit, in route order
  - a regional route opens zoomed in beyond the whole map
  - after panning or zooming, "Reset view" returns to the fitted view
- [ ] Tests on the rendered `/routes` page against the fake backend, sizing the map frame as the map tests do, cover every point above.
