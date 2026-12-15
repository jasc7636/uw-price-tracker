# 08 — Correcting and deleting an upload

**What to build:** On the upload detail page, the uploader (holding the upload's edit token) and admins can fix the OCR's mistakes:

- correct a reading's city, good, price, % and stock
- delete readings that shouldn't exist
- add readings the OCR missed
- correct the capture time
- delete the whole upload

All changes are reviewed and saved together. Members without rights keep the read-only view. See the spec, `.scratch/frontend/spec.md`, section "Pages → Upload detail and editor".

**Blocked by:** 05 — Uploading and "My uploads"; 07 — Upload detail (read-only)

**Status:** ready-for-agent

- [ ] **Who sees Edit:** an Edit action appears only with a covering edit token or an admin token.
- [ ] **While the upload is queued or processing,** Edit is disabled with "Editable once processing is done". A 409 from the server leads to the same state.
- [ ] **In edit mode:**
  - each reading's fields become inputs: city and good as selects limited to the canonical names, price, % and stock as number inputs, and stock may be set to sold out (0) or unknown
  - what the OCR read (raw text and confidence) stays visible next to each input
- [ ] **Changes are kept in a draft:**
  - field changes, highlighted
  - deleted readings, struck through until saved
  - added readings ("Add a missing reading": city, good, price, % required, stock optional)
  - a new `captured_at`, with a warning when it moves the readings into another price cycle
- [ ] **The bottom bar** shows the number of changes, with Discard and Save.
  - **Save** sends exactly one `PATCH /observations/{id}`, using the covering edit token, otherwise the admin token.
  - The returned observation replaces the page.
- [ ] **Errors:** `errors[].pointer` from a 400 or 422 is shown on the matching field or reading. Other errors are shown above the bar.
- [ ] Leaving with unsaved changes asks for confirmation, both for in-app navigation and for closing the tab.
- [ ] **Delete upload** is a danger action with a confirm. It sends `DELETE /observations/{id}`, removes the upload from the device's edit tokens, and returns to the uploads list.
- [ ] Corrected readings show "corrected by uploader / admin" with the OCR's original text still visible.
- [ ] The fake backend supports `PATCH` with the contract's update, delete and add entries, validation errors with pointers, and the 409 while processing.
- [ ] **Tests at the frontend seam cover:**
  - a draft with one change, one deletion and one addition producing one `PATCH` with three entries
  - the edit token used rather than the alliance token
  - an admin editing without an edit token
  - a member seeing no Edit
  - a 422 pointer shown on its field
  - the 409 state
  - the unsaved-changes guard
  - deleting the upload
