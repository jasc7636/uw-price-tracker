# 01 — Frontend foundation from the prototype

**What to build:** The web app's starting point on `main`. The frontend from the `prototype/frontend-visual-design` branch, reduced to the ledger direction, becomes an app shell. It has a router, every page as an empty placeholder, a fake backend for tests and local work, and a CI job. This is the prefactoring every other frontend ticket builds on. See the spec, `.scratch/frontend/spec.md`, sections "Starting point and stack", "Routing and URLs", "Development" and "Testing Decisions".

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] **Kept from the prototype:**
  - the stack: React 19, Vite, TypeScript, SCSS modules and Radix
  - the theme contract mechanism, the semantic tokens and text mixins, the mixins, and the style-token check
  - every component, the `lib` helpers and the `Api` interface
- [ ] **Only the ledger theme remains,** and its file keeps the name `_ledger.scss`.
- [ ] **Removed:**
  - the tavern, market and chart themes, their textures, and the fonts only they use
  - the prototype switcher, the token specimen and the variants list
  - the prototype-only tokens (bar colours, font, layer)
- [ ] The `data-theme` attribute is always `ledger`.
- [ ] **wouter routing:** `/`, `/new`, `/prices`, `/uploads`, `/uploads/:id`, `/routes`, `/map` and `/alliance` each render a placeholder page.
  - The AppBar navigation links to Prices, Uploads, Analyzer, Map and Alliance, and marks the current page.
  - The Upload button links to `/uploads`.
  - One error boundary wraps the page outlet.
- [ ] **The fake backend (MSW)** intercepts `fetch` and XHR and answers from in-memory state that follows the API contract.
  - It is seeded from the prototype's fixtures (the worker's real OCR results for the tracked test media).
  - It has a controllable clock.
  - It starts with the endpoints the prototype used (alliance, prices, one observation, media). Later tickets extend it.
- [ ] **Tests:** Vitest and Testing Library render the app at a URL in jsdom, with the fake backend. One smoke test renders the shell and navigates between two pages.
- [ ] **Running locally:**
  - `npm run dev` proxies `/api` to a local stack, by default `https://localhost`, changeable through an environment variable.
  - `npm run dev:mock` runs the app in the browser against the fake backend.
- [ ] **A CI frontend job** runs typecheck, the style-token check, the tests and the build, and fails when the generated API types differ from a fresh generation from the contract.
- [ ] The frontend README describes the commands and the styling rules.
