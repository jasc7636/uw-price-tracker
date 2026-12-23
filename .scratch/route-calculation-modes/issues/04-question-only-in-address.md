# 04 — The question lives only in the address

**What to build:** The analyzer no longer remembers the ship on the device. What is on screen comes from the page address alone. Each question asked can be shared as a link and is one entry in the browser history. Switching tabs keeps the capacity and the calculation mode. See the spec, `.scratch/route-calculation-modes/spec.md`, section "Frontend: the analyzer".

**Blocked by:** 01 — Calculation mode replaces the stock checkbox

**Status:** ready-for-agent

- [ ] **No device memory:** the analyzer no longer reads or writes the stored ship (capacity, start city, goods on board).
- [ ] **Cleanup:** on load, the app removes the stored ship of an older version once, if present.
- [ ] **Fresh form:** opening `/routes` without a question gives an empty form: no capacity, start city or goods on board, the tab's default sailings, and Current stock.
- [ ] **Address and history:**
  - The address changes only when a question is submitted, and each submit is one history entry, as today.
  - Inputs that weren't submitted stay out of the address.
- [ ] **Switching tabs:**
  - It carries over the capacity and the calculation mode of the tab being left, whether submitted or only typed.
  - Sailings resets to the new tab's default.
  - The start city and goods on board are not carried over.
- [ ] **Frontend tests at the `/routes` page seam:**
  - nothing is written to local storage
  - a stored ship from an older version is removed and not used to fill the form
  - a fresh `/routes` is empty
  - switching tabs carries capacity and mode and resets sailings
  - Back and Forward still lead to earlier questions
- [ ] **Old tests:** the tests about the remembered ship, and about shared links not mixing with it, are removed or rewritten for the new behaviour.
- [ ] **README:** the frontend README no longer mentions remembering the ship.
