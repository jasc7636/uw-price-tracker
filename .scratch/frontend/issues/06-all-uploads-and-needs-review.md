# 06 — All uploads and the Needs review list

**What to build:** Next to "My uploads", members can browse the whole alliance's uploads and filter them. Admins get a "Needs review" list of uploads whose readings are rejected, disputed, or unedited with warnings, so OCR mistakes can be found and fixed. See the spec, `.scratch/frontend/spec.md`, section "Pages → Upload list".

**Blocked by:** 05 — Uploading and "My uploads"

**Status:** ready-for-agent

- [ ] **The uploads page has tabs:** My uploads, All uploads, and Needs review (admins only).
- [ ] **All uploads** pages through `GET /observations`, newest first, with a "Load more" using `next_cursor`.
- [ ] All uploads can be filtered by city, status and cycle (current / all). The filters are kept in the query string.
- [ ] **Needs review** lists `GET /observations?needs_review=true`, paged the same way. Members don't see the tab.
- [ ] **Rows** use the same layout as My uploads.
  - Rows the device can edit (covering edit token, or admin) carry a "yours" or editable mark.
  - Failed rows show the failure reason.
- [ ] The fake backend supports the cursor, the status, city, cycle and `needs_review` filters.
- [ ] **Tests at the frontend seam cover:**
  - paging through two pages
  - each filter reaching the request and the URL
  - Needs review hidden for members and listed for admins
  - the editable mark following the edit tokens and the role
