# 04 — The market page, complete

**What to build:** The market page becomes the real one:

- filters and sort survive reloads and can be shared as a link
- prices download as CSV
- the page stays fresh by itself
- every source leads to its upload
- a disputed price shows all of its readings, including the ones that disagree

See the spec, `.scratch/frontend/spec.md`, sections "Pages → Market" and "Pages → Source sheet".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** ready-for-agent

- [ ] Search, city, good, % range and sort are kept in the query string and restored from it.
- [ ] **CSV:** `GET /prices?format=csv` is fetched with the Bearer header and saved as a file. No token appears in any link.
- [ ] **Data reloads:**
  - when `valid_until` passes
  - when the tab becomes visible with data older than about a minute
  - on an "upload finished" broadcast. The listener is in place now; ticket 05 sends the event.
- [ ] Once dismissed, the Welcome panel stays dismissed (local storage).
- [ ] The colours stay as the prototype has them: ≤ 95 % buy (green), ≥ 105 % sell (rust), neutral (brown) in between.
- [ ] A price with `current_stock: null` is shown as "stock unknown".
- [ ] **Source sheet "Open upload"** goes to `/uploads/:id?reading=<reading id>`.
- [ ] **For a disputed price, an extra "All readings (n)" tab:**
  - it lists the uploads from `GET /observations?city=…&item=…&cycle=current`
  - it loads an upload only when it is expanded
  - it shows that upload's readings of the (city, good) with value, status (agrees / disagrees / rejected) and the boxed frame
- [ ] The fake backend supports the prices CSV, the observations list with the city, item and cycle filters, and clock-driven cycle resets.
- [ ] **Tests at the frontend seam cover:**
  - URL round-trip of filters and sort
  - the CSV request carrying the Bearer header
  - a reload after the reset time
  - the disputed tab collecting a disagreeing reading from a second upload
  - the "Open upload" target
