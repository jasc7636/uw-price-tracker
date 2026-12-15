# 12 — Creating an alliance and the alliance page

**What to build:** A visitor starts a new alliance with just a name. They see both links once, with a clear warning to save the admin link, and continue straight into the app as admin. Every member gets an alliance page with the current cycle's stats and coverage, the member link to invite others, and the alliances stored on this device. See the spec, `.scratch/frontend/spec.md`, sections "Pages → New alliance" and "Pages → Alliance".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** ready-for-agent

- [ ] **`/new`** works without a token. It has one name field (1–64 characters, validated before sending) and sends `POST /alliances` without a token.
- [ ] **On success:**
  - the admin token is stored and made the active alliance
  - a result screen shows the member link and the admin link, each with Copy, plus Share for the member link (the device's share sheet where available)
  - a warning says the admin link is shown only now
  - Continue goes to `/prices`
- [ ] **A 429** shows when to try again, from `Retry-After`. Field errors (400/422) are shown on the name.
- [ ] **`/alliance` shows:**
  - name and creation date
  - the cycle: valid until, with a countdown
  - stats: cities with prices, prices, disputed, uploads this cycle, being read now, last upload
  - coverage: "N of 40 cities have prices" from `GET /coverage`, linking to the map
- [ ] **The member link** is shown with Copy and Share.
- [ ] **"This device"** lists the stored alliances with their roles, with switch and forget.
  - It shows how many uploads can still be corrected on this device for each alliance.
  - Forgetting warns that corrections won't be possible afterwards.
- [ ] The fake backend supports alliance creation (including 429 with `Retry-After`) and coverage.
- [ ] **Tests at the frontend seam cover:**
  - creating an alliance storing an admin entry and activating it
  - both links shown
  - the 429 message
  - stats and coverage rendered
  - forgetting from the device list
