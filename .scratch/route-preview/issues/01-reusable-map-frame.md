# 01 — Prefactor: a reusable map frame

**What to build:** The world map is split into two parts. The **frame** keeps the coastline, pan, zoom, zoom buttons and detail level. The **layer** on top is supplied by the caller. The Map page supplies today's price markers, so that a route preview can later supply its own markers and arcs. The frame also takes a start view from its caller, and "Reset view" returns to that view. It still defaults to today's start view. Nothing a member sees on the Map page changes. See the spec, `.scratch/route-preview/spec.md`, section "Frontend: the map".

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] The frame can be used without price markers. It gives its layer what it needs to place things: the current view, the frame size, a way to turn map positions into frame positions, and the detail level.
- [ ] A layer can draw in map units in the same space as the coastline (for arcs), as well as place HTML elements over the map (for markers and labels).
- [ ] The frame takes an optional start view. "Reset view" returns to it, and without one it behaves as today.
- [ ] The Map page renders exactly as before: price markers, names by detail level, opening a city, bringing an opened city into view, the zoom buttons and the legend.
- [ ] All existing map tests pass unchanged.
