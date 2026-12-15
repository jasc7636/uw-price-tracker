# 11 — Map

**What to build:** A map of the 40 cities in the ledger style that shows at a glance where the alliance has data this cycle and where buying is good. A good selector shows one good's % in every city. Tapping a city opens its prices with their sources. A list says where screenshots are still missing. See the spec, `.scratch/frontend/spec.md`, section "Pages → Map".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** ready-for-agent

- [ ] **The base map** is our own coastline drawing.
  - It uses public-domain Natural Earth coastlines, simplified into a static SVG and cropped to the area of the 40 cities.
  - Its colours (sea, land, coast, grid) are new theme contract keys set in the ledger theme.
- [ ] **City positions** are real longitudes and latitudes in a frontend data module, projected onto the map. The base image and the positions can be swapped later.
- [ ] **Markers:**
  - hollow when the city has no price this cycle
  - otherwise filled and coloured by the price level of the city's cheapest good with `current_stock > 0`, labelled with its % when zoomed in
  - sold-out goods and goods with unknown stock are ignored
  - a conflict dot when any of the city's prices is disputed
- [ ] **The good selector** ("Cheapest good" by default) recolours each city by the selected good's %. Cities without a price for it are hollow. The selection is kept in the query string.
- [ ] **Navigation:**
  - pinch to zoom and pan on touch; wheel and drag on desktop
  - region buttons: Europe · Africa & Middle East · Asia & Oceania · Americas
  - labels appear when they fit
- [ ] **The city panel** (bottom sheet on a phone, side panel from lg) shows:
  - the city name and its specialty good
  - "N prices known · M sold here", where M counts prices with a known stock
  - the disputed count and the last read time
  - its prices as the price list, each opening the source sheet
  - "See in market list" (`/prices?city=…`), and "Upload a screenshot" when there is no data
- [ ] There is no missing-goods count, because cities sell only some goods.
- [ ] A "No data yet" list of cities, in the order of `GET /coverage`.
- [ ] **Tests at the frontend seam cover:**
  - the cheapest-good rule skipping a sold-out cheaper good and a stock-less one
  - a hollow marker for a city without prices
  - the good selector recolouring and hollowing
  - the city panel counts
  - a price in the panel opening its source
