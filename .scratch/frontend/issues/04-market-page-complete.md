# 04 — The market page, complete

**What to build:** The market page becomes the real one:

- filters and sort survive reloads and can be shared as a link
- prices download as CSV
- the page stays fresh by itself
- every source leads to its upload
- a disputed price shows all of its readings, including the ones that disagree

See the spec, `.scratch/frontend/spec.md`, sections "Pages → Market" and "Pages → Source sheet".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** done

- [x] Search, city, good, % range and sort are kept in the query string and restored from it.
- [x] **CSV:** `GET /prices?format=csv` is fetched with the Bearer header and saved as a file. No token appears in any link.
- [x] **Data reloads:**
  - when `valid_until` passes
  - when the tab becomes visible with data older than about a minute
  - on an "upload finished" broadcast. The listener is in place now; ticket 05 sends the event.
- [x] Once dismissed, the Welcome panel stays dismissed (local storage).
- [x] The colours stay as the prototype has them: ≤ 95 % buy (green), ≥ 105 % sell (rust), neutral (brown) in between.
- [x] A price with `current_stock: null` is shown as "stock unknown".
- [x] **Source sheet "Open upload"** goes to `/uploads/:id?reading=<reading id>`.
- [x] **For a disputed price, an extra "All readings (n)" tab:**
  - it lists the uploads from `GET /observations?city=…&item=…&cycle=current`
  - it loads an upload only when it is expanded
  - it shows that upload's readings of the (city, good) with value, status (agrees / disagrees / rejected) and the boxed frame
- [x] The fake backend supports the prices CSV, the observations list with the city, item and cycle filters, and clock-driven cycle resets.
- [x] **Tests at the frontend seam cover:**
  - URL round-trip of filters and sort
  - the CSV request carrying the Bearer header
  - a reload after the reset time
  - the disputed tab collecting a disagreeing reading from a second upload
  - the "Open upload" target

## Comments

**Done** in the commit "feat: the complete market page", review fixes included, on `feature/frontend`. Typecheck, style-token check, 93 tests and the build pass. Also checked in a browser at phone and desktop width, against the fake backend.

- **For ticket 05:** send `{ type: 'upload-finished', allianceId }` on the `uw.uploads` BroadcastChannel (`frontend/src/uploads/uploadEvents.ts`). A channel doesn't hear its own messages, so send it on another `BroadcastChannel` object than the listener's for the polling tab to reload too.
- **For tickets 10 and 11:** `useCycleData()` keeps prices fresh. A link to the filtered market list is `/prices?city=…&item=…`.
- URL parameters: `q`, `city`, `item`, `pct=95-105`, `sort=city-asc`. The address follows 300 ms after the last change, because Safari limits how often a page may change it.
- The CSV always holds every current price, whatever the filters show.
- The n in "All readings (n)" is the price's `readings`, which the server counts without rejected and incomplete readings. The tab lists those too, and says so.
- The observations list matches city and good separately, so it can return an upload without a reading of that good in that city. Such an upload says so when expanded.
- "All readings" lists at most the newest 200 uploads, with a note when there are more.
- "Open upload" leads to the placeholder page until ticket 07.
- The fake backend's observations list has paging, but no `id`, `status` or `needs_review` filter yet.
