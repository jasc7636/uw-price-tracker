# 12 — Creating an alliance and the alliance page

**What to build:** A visitor starts a new alliance with just a name. They see both links once, with a clear warning to save the admin link, and continue straight into the app as admin. Every member gets an alliance page with the current cycle's stats and coverage, the member link to invite others, and the alliances stored on this device. See the spec, `.scratch/frontend/spec.md`, sections "Pages → New alliance" and "Pages → Alliance".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** done

- [x] **`/new`** works without a token. It has one name field (1–64 characters, validated before sending) and sends `POST /alliances` without a token.
- [x] **On success:**
  - the admin token is stored and made the active alliance
  - a result screen shows the member link and the admin link, each with Copy, plus Share for the member link (the device's share sheet where available)
  - a warning says the admin link is shown only now
  - Continue goes to `/prices`
- [x] **A 429** shows when to try again, from `Retry-After`. Field errors (400/422) are shown on the name.
- [x] **`/alliance` shows:**
  - name and creation date
  - the cycle: valid until, with a countdown
  - stats: cities with prices, prices, disputed, uploads this cycle, being read now, last upload
  - coverage: "N of 40 cities have prices" from `GET /coverage`, linking to the map
- [x] **The member link** is shown with Copy and Share.
- [x] **"This device"** lists the stored alliances with their roles, with switch and forget.
  - It shows how many uploads can still be corrected on this device for each alliance.
  - Forgetting warns that corrections won't be possible afterwards.
- [x] The fake backend supports alliance creation (including 429 with `Retry-After`) and coverage.
- [x] **Tests at the frontend seam cover:**
  - creating an alliance storing an admin entry and activating it
  - both links shown
  - the 429 message
  - stats and coverage rendered
  - forgetting from the device list

## Comments

**Done** in the commit "feat: starting an alliance and the alliance page", review fixes included, on `main`. Typecheck, style-token check, all tests and the build pass. Also looked at in Chromium against the fake backend, at phone and desktop widths. Not tried on a real phone (where the share sheet matters), or against the real server.

- **After a 429** the button stays usable: the limit is per network, and a phone can change that.
- **Leaving `/new` while the request runs:** the alliance is stored without switching to it. Its links are not shown then; until ticket 13 shows the admin link, only local storage has it.
- **An answer that gets lost** may leave an alliance behind that nobody has a link of. The API has no way to tell, so the form only says that no answer came.
- **An alliance whose link no longer works** has no Switch in "This device", only Forget.
- **Switching here doesn't ask** about unsaved changes, because the alliance page has none.
- **The "could not be loaded, Try again" block** is now a component, `LoadState`, used by the market, analyzer, map and alliance pages (left over from ticket 11).
- **For ticket 13:** `AllianceLink` shows a link with Copy and Share, and the fake backend makes tokens with `linkToken()`.
- **Left for later:** with an alliance active, nothing in the app links to `/new`, and a link can't be pasted: the landing page has both, but redirects to `/prices`.
