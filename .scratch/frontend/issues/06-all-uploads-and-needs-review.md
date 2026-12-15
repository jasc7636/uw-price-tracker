# 06 — All uploads and the Needs review list

**What to build:** Next to "My uploads", members can browse the whole alliance's uploads and filter them. Admins get a "Needs review" list of uploads whose readings are rejected, disputed, or unedited with warnings, so OCR mistakes can be found and fixed. See the spec, `.scratch/frontend/spec.md`, section "Pages → Upload list".

**Blocked by:** 05 — Uploading and "My uploads"

**Status:** done

- [x] **The uploads page has tabs:** My uploads, All uploads, and Needs review (admins only).
- [x] **All uploads** pages through `GET /observations`, newest first, with a "Load more" using `next_cursor`.
- [x] All uploads can be filtered by city, status and cycle (current / all). The filters are kept in the query string.
- [x] **Needs review** lists `GET /observations?needs_review=true`, paged the same way. Members don't see the tab.
- [x] **Rows** use the same layout as My uploads.
  - Rows the device can edit (covering edit token, or admin) carry a "yours" or editable mark.
  - Failed rows show the failure reason.
- [x] The fake backend supports the cursor, the status, city, cycle and `needs_review` filters.
- [x] **Tests at the frontend seam cover:**
  - paging through two pages
  - each filter reaching the request and the URL
  - Needs review hidden for members and listed for admins
  - the editable mark following the edit tokens and the role

## Comments

**Done** in the commit "feat: all uploads and the Needs review list", review fixes included, on `feature/frontend`. Typecheck, style-token check, 177 tests and the build pass. The state before the review fixes was also checked in a browser at phone and desktop width, against the fake backend. Not tried against the real server.

- The open tab is in the query string too (`?tab=all`, `?tab=review`). The filters are in it only while All uploads is open; Back from another tab restores them.
- The mark says "Yours" with a covering edit token, and "Editable" on an admin's other rows.
- **Beyond the ticket:** Cancel asks for the upload's status before it deletes. A list may be out of date, and the server also deletes finished uploads, with their readings.
- The lists load again when files were uploaded in this tab, or an upload of this device finished. What other members do shows only when a list is opened again.
- **For tickets 07 and 08:** `useUploads().mayEditAs(id)` replaces `mayEdit(id)`: `'uploader'`, `'admin'` or null. `deleteUpload(id)` deletes in any status; `cancelUpload(id)` only an upload that isn't finished. `TabList` is the shared row of tabs.
