# Frontend

The web app for alliance members: React 19, Vite, TypeScript, SCSS modules,
Radix UI primitives and wouter for routing. The spec is
`.scratch/frontend/spec.md`.

So far it has the access to an alliance (links, stored alliances, the landing
page) and the market page. The other pages are placeholders; the tickets in
`.scratch/frontend/issues/` fill them. The Go server serves the built files from `/`, on the same origin as
the API (`/api/v1`): the server image runs `npm run build` and serves `dist/`,
and every route of the app can be loaded directly. How, and how it is
cached: "Web app" in [`../server/README.md`](../server/README.md).

## Access

There are no accounts: an alliance's link carries its token in the fragment
(`/#uwm_…` for members, `/#uwa_…` for admins).

- **Opening a link:** the app removes the token from the address bar at once,
  asks `GET /alliances` which alliance and role it has, and stores it. A
  member link replaces a stored admin link only after the user confirms.
  Pasting a link on the landing page does the same.
- **Local storage** holds the alliances (`uw.alliances`: ID, name, role, token,
  invalid) and the active one's ID (`uw.activeAlliance`). Only
  `src/access/tokenStore.ts` touches them. Other tabs follow through the
  `storage` event.
- **A 401** marks the alliance invalid. It stays stored, and the landing page
  tells the user to ask for the new link.
- **Without an alliance whose link works**, every page except `/new` leads to
  the landing page (`/`). With one, `/` leads to `/prices`.
- **The API client** (`src/api/client.ts`) sends the token as
  `Authorization: Bearer …`. Only the media URLs for `<img>` and `<video>`
  carry it as `?token=`, through `api.mediaUrl()`. Error answers become an
  `ApiError`.

## Market page

- **Filters and sort** live in the query string (`q`, `city`, `item`,
  `pct=95-105`, `sort=city-asc`), read and written only by
  `src/lib/marketView.ts`. The address follows a moment after the last change,
  because Safari limits how often a page may change it. Defaults are left out, and values that mean nothing
  are ignored.
- **Fresh data:** `useCycleData()` loads data of the current price cycle, and
  again when the cycle ends, when an upload of the alliance finished, and when
  the tab becomes visible with data older than a minute. A reload that fails is
  tried again every 30 seconds. Use it for every page
  that shows current prices.
- **"Upload finished"** is a message on the `uw.uploads` BroadcastChannel
  (`src/uploads/uploadEvents.ts`). Nothing sends it yet.
- **The CSV file** is fetched with the bearer header and then saved, so no link
  holds a token.
- **The source sheet** follows its price when the prices are reloaded, and
  closes when the price is gone after a reset.
- **Local storage:** `uw.welcomeDismissed` is set once the Welcome panel was
  dismissed.

## Commands

```sh
npm install
npm run dev           # the app, with /api proxied to a running stack
npm run dev:mock      # the app against the fake backend, no stack needed
npm test              # Vitest, once (npm run test:watch to keep watching)
npm run typecheck
npm run check:styles  # fails on raw values in component styles
npm run build         # into dist/
npm run gen:api       # regenerate src/api/schema.d.ts from ../api/openapi.yaml
```

- **`npm run dev`** proxies `/api` to `https://localhost`, the Compose stack
  started with `DOMAIN=localhost`. Its certificate comes from Caddy's own CA,
  so the proxy doesn't check it. To use another stack, set
  `API_PROXY_TARGET`, in the environment or in `frontend/.env.local` (not
  checked in):

  ```sh
  API_PROXY_TARGET=http://localhost:8080 npm run dev
  ```

- **`npm run dev:mock`** runs the fake backend in the browser (a Mock Service
  Worker). The browser console prints a member link and an admin link of the
  seeded alliance, and a member link of a second one without uploads.

CI runs the typecheck, the style check, the tests and the build. It fails
when `src/api/schema.d.ts` differs from a fresh `npm run gen:api`, so run it
and commit the result after changing the contract.

## Layout

- `src/App.tsx`: the shell. The AppBar, and the routes inside one error
  boundary.
- `src/pages/`: one component per page.
- `src/components/`: the shared components.
- `src/lib/`: formatting, sorting and game-rule helpers, the market page's URL
  state, and hooks for loading data.
- `src/uploads/`: what the tabs tell each other about uploads.
- `src/access/`: alliance links, the token store, and `useAccess()`.
- `src/api/`: the API client and the types generated from the contract.
- `src/fake/`: the fake backend (see below).
- `src/test/`: the test setup and `renderApp()`.

## Tests

Tests drive the whole app the way a user does. Each renders the app at a URL
in jsdom with `renderApp(url)`, and checks only what a user or the server
could see: the page, local storage, and the HTTP requests that went out. They
never reach into component state, hooks or module internals, so they survive
refactoring.

The fake backend (`src/fake/`) answers every API call. Mock Service Worker
intercepts `fetch` and `XMLHttpRequest`, and the handlers answer from
in-memory state that follows `api/openapi.yaml`: tokens and roles, problem+json
errors, cycles and consensus. A request no handler answers fails the test.

- It is seeded with two alliances (`SEED` in `src/fake/seed.ts` has their
  tokens). The first has the worker's real OCR results for the tracked test media in
  `worker/tests/imgs`. `src/fake/fixtures/generate_fixtures.py` writes them.
- It has a controllable clock: `backend.clock.set(…)` and
  `backend.clock.advance(ms)`. It also follows the system time, so
  `vi.setSystemTime` moves it too.
- To set up a situation the API can't create, a test may change
  `backend.state` directly before it acts (e.g. remove a token, as a rotation
  would). Tests never read it to check results: they check the page, local
  storage and the requests.
- For a network failure or a delayed answer, which the state can't express, a
  test puts its own handler in front of `backend.handlers`.
- It has the endpoints the pages use so far: alliance, prices (also as CSV),
  the observations list (filters `city`, `item` and `cycle`, and paging), one
  observation, and media. Each new page extends it.
- `src/fake/backend.test.ts` checks the fake itself against the contract, over
  `fetch` and XHR only, so that app tests can trust its answers. Extend it
  with each new endpoint.

## Styling rules

- Only the ledger theme exists. `src/styles/themes/_ledger.scss` is a map that
  must define every key in `themes/_contract.scss`, checked at compile time. It
  becomes CSS custom properties under `[data-theme='ledger']`, which
  `index.html` always sets.
- Raw values (colours, font names, radii, shadows, lengths) live only in the
  theme file and in `src/styles/tokens/`.
- `src/styles/tokens/`: the semantic SCSS variables components use
  (`$color-text`, `$space-4`, `$font-size-md`, …) and the text mixins
  (`text-display`, `text-body`, `text-label`, `text-data`).
- `src/styles/_mixins.scss`: breakpoints (`bp-up('sm' | 'md' | 'lg')`), the
  focus ring, and surfaces.
- Component styles (`*.module.scss`) start with `@use '@/styles' as *;` and
  use only tokens and mixins. `npm run check:styles` fails on raw colours and
  lengths in them.
- A new visual need, such as a new colour, is added as a theme contract key
  first, then given a value in `_ledger.scss` and a token.
- Styles are written for phones first, then extended upwards with `bp-up`.
- The app must work under a strict Content-Security-Policy: no inline
  scripts and no `data:` URLs. The build never inlines assets.
