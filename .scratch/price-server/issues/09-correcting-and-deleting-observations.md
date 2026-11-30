# 09 — Correcting and deleting observations

**What to build:** An uploader can fix or remove their own upload with the edit token, and an admin can do so for any observation. Corrections are validated with the same rules as OCR.
- **Edit token:** `POST /uploads` returns one edit token per request, covering every new observation of that request, shown once and stored as a hash. It's left out when nothing new was accepted.
  - Edit tokens never expire and survive link rotation.
  - A token stops working when all observations it covers are deleted.
- **`PATCH /observations/{oid}`** with the admin token or the matching edit token:
  - update a reading (`id` plus fields), delete one (`id` with `delete: true`), or add one (no `id`); the three are told apart by their fields;
  - change `captured_at`, which can move all readings into another cycle.
- **Validation:** changed and added values go through the shared rules (matched names, percentage range, `rounded_pct`, weight). Values that fail them give 422 with a pointer to the field, and nothing is stored.
- **What an edit changes:** edited and added readings get `edited_by` (`uploader` or `admin`) and `edited_at`.
  - An edited field changes only `value`. The OCR's raw text, confidence and engine are kept.
  - Added readings have null raw, confidence and engine.
- **409** while the observation is `queued` or `processing`.
- **`DELETE /observations/{oid}`** removes the observation, its readings and its media. The row is deleted first, then the file.
- **Server rules:** the server loads the shared rules file from `RULES_FILE`, validates it against its schema at startup, and implements the plausibility checks.

See the spec (stories 20–21, 44–50; Implementation Decisions → Rules loader (server), Validation, API contract changes).

**Blocked by:** 05 — Tracer bullet: screenshot upload to price

**Status:** ready-for-agent

- [ ] The upload response carries an edit token exactly when at least one new file was accepted, and it covers exactly those observations.
- [ ] `PATCH` with the edit token works on its own observations and gives 403 on others. The admin token works on all.
- [ ] Update, delete and add all work in one request. The response is the updated observation.
- [ ] Inconsistent values (e.g. a price that doesn't round to the given percentage) give 422 with a field pointer, and nothing changes.
- [ ] Changing `captured_at` moves readings between cycles, and prices reflect it.
- [ ] `PATCH` on a queued or processing observation gives 409.
- [ ] `DELETE` removes row, readings and file. An edit token whose observations are all gone gets 401.
- [ ] The server refuses to start with a rules file that violates the schema.
- [ ] Seam 1 tests cover all of the above.
