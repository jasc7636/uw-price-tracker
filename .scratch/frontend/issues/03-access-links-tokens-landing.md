# 03 — Access: links, tokens and the landing page

**What to build:** The tracer bullet. A member opens their alliance's link, lands on the prices page showing real data from the API, and is still signed in after a restart and in every tab. A visitor without a link sees the landing page. Several alliances can be stored on a device, with one active at a time. See the spec, `.scratch/frontend/spec.md`, sections "Token store module", "API client module" and "Pages → Landing".

**Blocked by:** 01 — Frontend foundation from the prototype

**Status:** done

- [x] **The API client** implements the `Api` interface over `fetch`, typed from the generated contract types.
  - Every call sends `Authorization: Bearer`. `?token=` is used only for media URLs.
  - `problem+json` errors become typed errors with status, type, detail, field errors and `Retry-After`.
- [x] **Reading a link:** a token in the URL fragment is read and removed from the address bar. The app checks it with `GET /alliances` and merges it into the token store:
  - **New alliance:** added and made active.
  - **Same alliance, admin token:** replaces a stored member token.
  - **Same alliance, member token:** replaces a stored admin token only after the user confirms.
- [x] **The token store** keeps alliance entries (ID, name, role, token, invalid) and the active alliance in local storage, and keeps every tab in sync through the `storage` event.
- [x] **A 401** on the active alliance marks its entry invalid. It isn't deleted.
- [x] **Forgetting an alliance** removes it from the device.
- [x] **The AppBar** shows the active alliance's name, and an alliance switcher when more than one alliance is stored.
- [x] **The landing page (`/` without a valid active token)** shows:
  - what the site does and the three steps
  - a field that accepts a pasted link or bare token
  - "Start a new alliance" (links to `/new`)
  - stored alliances whose link no longer works, with "ask your admin for the new link" and Forget
- [x] **Redirects:** with an active token, `/` redirects to `/prices`. Without one, every page except `/new` redirects to `/`.
- [x] **The prices page** shows the alliance's real prices and cycle stats through the client, still in the prototype's form. The source sheet loads media through `?token=` URLs.
- [x] The fake backend supports `GET /alliances` with member and admin roles, and 401 for unknown or rotated tokens.
- [x] **Tests at the frontend seam cover:**
  - a link stored and removed from the URL
  - the admin-over-member merge, and the confirm before a downgrade
  - switching alliances
  - forget
  - invalid on 401
  - a second tab following a change through a `storage` event
  - Bearer on API calls, and `?token=` only on media

## Comments

**Done** in the commit "feat: alliance links, stored alliances and the landing page", review fixes included, on `feature/frontend`. Typecheck, style-token check, 53 tests and the build pass.

- The token store is `frontend/src/access/tokenStore.ts`; pages use `useAccess()`. `merge()` refuses to replace an admin link with a member link unless told to.
- Local storage keys: `uw.alliances` and `uw.activeAlliance`.
- The prototype's CSV button did nothing, so it is left out until ticket 04. "Open upload" in the source sheet still does nothing (ticket 04), and the Welcome panel comes back after a reload (ticket 04).
- Forget is offered only for alliances whose link no longer works. Ticket 12 adds it for the others, in "This device".
- `useApi()` needs an active alliance. `POST /alliances` on `/new` (ticket 12) needs a call without a token.
- `ApiError` carries field errors and `Retry-After`, but no page shows them yet, so no test covers them.
- The navigation and the Upload button are hidden without an alliance whose link works.
- Two links opened in the same tab within the same moment: only the second is stored.
- The fake backend has a second alliance without uploads (`SEED.secondAlliance`).
