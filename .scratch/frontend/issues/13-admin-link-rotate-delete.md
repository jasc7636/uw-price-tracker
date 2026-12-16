# 13 — Admin: admin link, rotating and deleting

**What to build:** On the alliance page, an admin can reveal and copy their admin link to move it to another device. They can rotate both links when one has leaked, without locking themselves out, and delete the alliance. See the spec, `.scratch/frontend/spec.md`, section "Pages → Alliance" (admin-only section).

**Blocked by:** 12 — Creating an alliance and the alliance page

**Status:** done

- [x] The admin-only section is shown only when the active entry's role is admin.
- [x] **"Your admin link"** is rebuilt from the stored token as the origin plus `#<token>`, hidden until Show is tapped, with Copy.
- [x] **Rotate links:**
  - a confirm explains that both links change and the old member link stops working for everyone
  - while the request runs, the page says not to close it
  - on success, the new admin token replaces the stored one at once and every tab follows
  - both new links are shown with Copy, Share and the save-it-now warning
- [x] **Delete alliance:**
  - a danger confirm that requires typing the alliance name
  - on success, the alliance is forgotten on this device, with its edit tokens, and the app goes to the landing page, or to another stored alliance
- [x] Members never see these actions. A 403 is shown as a rights error.
- [x] The fake backend supports rotation (old tokens answer 401 afterwards) and alliance deletion.
- [x] **Tests at the frontend seam cover:**
  - the admin section hidden for members
  - reveal and copy
  - rotation replacing the stored token, with a second tab following through the `storage` event
  - the old token no longer being used
  - delete requiring the typed name and forgetting the alliance

## Comments

**Done** in the commit "feat: admin link, rotating the links and deleting the alliance", review fixes included, on `main`. Typecheck, style-token check, all tests and the build pass. Also looked at in Chromium against the fake backend, at phone and desktop widths, before the review fixes. Not tried against the real server.

- **Rotating takes the place of every page** until the user is done with the new links. A `401` to another request with the old token can arrive before the new links do, and would otherwise take the page away.
- **Only the member link has Share**, as on `/new`: the page says not to share the admin link.
- **When the new admin link can't be stored**, the links stay until "I saved both links", and closing the tab asks.
- **A deletion whose answer got lost:** trying again gets a `401`, and then the alliance is forgotten. When another request gets the `401` first, the landing page lists the alliance as a link that no longer works, to forget by hand.
- **Left as it is:**
  - Two tabs that write the stored alliances in the same instant can overwrite each other, as before this ticket. If that hits a rotation, the page that rotated still shows the new links.
  - A failed deletion isn't told to a user who left the page meanwhile. The alliance is still there then.
