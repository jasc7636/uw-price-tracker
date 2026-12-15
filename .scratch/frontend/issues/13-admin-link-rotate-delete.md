# 13 — Admin: admin link, rotating and deleting

**What to build:** On the alliance page, an admin can reveal and copy their admin link to move it to another device. They can rotate both links when one has leaked, without locking themselves out, and delete the alliance. See the spec, `.scratch/frontend/spec.md`, section "Pages → Alliance" (admin-only section).

**Blocked by:** 12 — Creating an alliance and the alliance page

**Status:** ready-for-agent

- [ ] The admin-only section is shown only when the active entry's role is admin.
- [ ] **"Your admin link"** is rebuilt from the stored token as the origin plus `#<token>`, hidden until Show is tapped, with Copy.
- [ ] **Rotate links:**
  - a confirm explains that both links change and the old member link stops working for everyone
  - while the request runs, the page says not to close it
  - on success, the new admin token replaces the stored one at once and every tab follows
  - both new links are shown with Copy, Share and the save-it-now warning
- [ ] **Delete alliance:**
  - a danger confirm that requires typing the alliance name
  - on success, the alliance is forgotten on this device, with its edit tokens, and the app goes to the landing page, or to another stored alliance
- [ ] Members never see these actions. A 403 is shown as a rights error.
- [ ] The fake backend supports rotation (old tokens answer 401 afterwards) and alliance deletion.
- [ ] **Tests at the frontend seam cover:**
  - the admin section hidden for members
  - reveal and copy
  - rotation replacing the stored token, with a second tab following through the `storage` event
  - the old token no longer being used
  - delete requiring the typed name and forgetting the alliance
