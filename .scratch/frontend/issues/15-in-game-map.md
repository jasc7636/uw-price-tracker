# 15 — A map like the one in the game

**What to build:** The map has the shape of the in-game map instead of a real world map, with the cities where the game has them. City markers stand out, and all city names show at once. See the spec, `.scratch/frontend/spec.md`, section "Pages → Map".

**Blocked by:** 11 — Map

**Status:** done

- [x] **The base map** has the coastlines of the in-game map, traced into our own SVG in the ledger colours. No art of the game is used or kept in the repository. The grid is gone.
- [x] **City positions** are those of the in-game map.
- [x] **Markers** stand out:
  - a badge with pointed ends in the colour of the price level, with the % inside
  - a light badge with a thick dark edge and a `?` for "No prices yet", or a `–` for "Nothing known to be in stock"
  - an edge of gold and dark stripes, like warning tape, for disputed prices
  - the same symbols in the legend
- [x] **Names** show all at once or not at all, and each stays on one side of its marker:

  | Width of the whole map | Names | Marker |
  |---|---|---|
  | from 740px | 15px | badge with the % |
  | from 640px | 13px | small badge with the % |
  | from 460px | 13px | diamond |
  | below | hidden | diamond |

- [x] **Size:** at least 380px high, but never higher than the space below the header. At the smallest zoom the map fills its frame.
- [x] **A phone starts** with all but the 8 American cities in view.
- [x] **Buttons on the map**, at the bottom right: zoom in, zoom out, reset view. They replace the region buttons and "Whole map".
- [x] **Tests** cover what shows at which size, the start on a phone, the zoom buttons, and that no name covers another name or a marker at any zoom.

## Comments

- Tried in Chromium at 13 window sizes, and with emulated touch on a phone. Not tried on a real phone or in Safari.
- **On a phone, Darwin is behind the zoom buttons at the start.** Swiping the map to the left, or opening Darwin from the list, brings it out. Names at the edge of the view are cut off, as the map goes on there.
- **On a low, wide screen** (about 1366 × 650) the map is cut off at the top and bottom, because it fills its frame: Stockholm, Buenos Aires, Cape Town and Pinjarra are outside at first.
- **The limits are for the browser's usual font size** and grow with it, as badges and names do.
- **The header's height** is measured now (`AppBar.tsx`), because it depends on the number of alliances. A fixed one left small phones too little room for the names.
- **The limits are lower than first agreed** (650, 550 and 460px instead of 720, 600 and 470px), and small names are 13px instead of 12px: the real font is narrower than estimated. See below for what they are now.
- **Changed afterwards:** the markers were pills and dots, with a red dot for disputed prices that was hard to see. Now they have pointed ends, and disputed prices a striped edge. The limits for the % went up to 740 and 640px. Before, Hamburg's badge covered a part of Amsterdam's % on small maps.
