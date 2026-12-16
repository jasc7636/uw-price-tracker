# 11 — Map

**What to build:** A map of the 40 cities in the ledger style that shows at a glance where the alliance has data this cycle and where buying is good. A good selector shows one good's % in every city. Tapping a city opens its prices with their sources. A list says where screenshots are still missing. See the spec, `.scratch/frontend/spec.md`, section "Pages → Map".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** done

- [x] **The base map** is our own coastline drawing.
  - It uses public-domain Natural Earth coastlines, simplified into a static SVG and cropped to the area of the 40 cities.
  - Its colours (sea, land, coast, grid) are new theme contract keys set in the ledger theme.
- [x] **City positions** are real longitudes and latitudes in a frontend data module, projected onto the map. The base image and the positions can be swapped later.
- [x] **Markers:**
  - hollow when the city has no price this cycle
  - otherwise filled and coloured by the price level of the city's cheapest good with `current_stock > 0`, labelled with its % when zoomed in
  - sold-out goods and goods with unknown stock are ignored
  - a conflict dot when any of the city's prices is disputed
- [x] **The good selector** ("Cheapest good" by default) recolours each city by the selected good's %. Cities without a price for it are hollow. The selection is kept in the query string.
- [x] **Navigation:**
  - pinch to zoom and pan on touch; wheel and drag on desktop
  - region buttons: Europe · Africa & Middle East · Asia & Oceania · Americas
  - labels appear when they fit
- [x] **The city panel** (bottom sheet on a phone, side panel from lg) shows:
  - the city name and its specialty good
  - "N prices known · M sold here", where M counts prices with a known stock
  - the disputed count and the last read time
  - its prices as the price list, each opening the source sheet
  - "See in market list" (`/prices?city=…`), and "Upload a screenshot" when there is no data
- [x] There is no missing-goods count, because cities sell only some goods.
- [x] A "No data yet" list of cities, in the order of `GET /coverage`.
- [x] **Tests at the frontend seam cover:**
  - the cheapest-good rule skipping a sold-out cheaper good and a stock-less one
  - a hollow marker for a city without prices
  - the good selector recolouring and hollowing
  - the city panel counts
  - a price in the panel opening its source

## Comments

**Done** in the commit "feat: the map", review fixes included, on `main`. Typecheck, style-token check, all tests and the build pass. Also tried in Chromium against the fake backend: wheel and drag on a desktop, pinch, pan and tap with emulated touch on a phone. Not tried on a real phone, in Safari, or against the real server.

- **St. George’s** is placed at São Jorge da Mina (Elmina, Ghana), because the game lists it among the African cities. That is an assumption: if it is wrong, change it in `frontend/src/lib/cityFacts.ts`. Jamaica is Kingston, Ceylon is Colombo, Edo is Tokyo.
- **Specialty goods** come from the table in the root `README.md`.
- **A city with prices but nothing known to be in stock** is grey. The ticket doesn't say how to mark it; hollow would claim that it has no data.
- **The % is part of a city's label**, so it shows when the label fits. On a phone that takes zooming in; on a wide screen many fit right away.
- **The last read time** is the newest of the coverage's `last_captured_at` and the capture times of the prices: the first is null when no reading of the city has a stock.
- **Added beyond the ticket:** a "Whole map" button, since zooming out by hand needs a wheel or two fingers; a legend; and a theme key for the shallows along the coast.
- **Left for later:** the "could not be loaded, Try again" block now exists on the market, analyzer and map pages, and could become a component.
