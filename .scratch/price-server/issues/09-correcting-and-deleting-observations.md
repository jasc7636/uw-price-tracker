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

**Status:** done

- [x] The upload response carries an edit token exactly when at least one new file was accepted, and it covers exactly those observations.
- [x] `PATCH` with the edit token works on its own observations and gives 403 on others. The admin token works on all.
- [x] Update, delete and add all work in one request. The response is the updated observation.
- [x] Inconsistent values (e.g. a price that doesn't round to the given percentage) give 422 with a field pointer, and nothing changes.
- [x] Changing `captured_at` moves readings between cycles, and prices reflect it.
- [x] `PATCH` on a queued or processing observation gives 409.
- [x] `DELETE` removes row, readings and file. An edit token whose observations are all gone gets 401.
- [x] The server refuses to start with a rules file that violates the schema.
- [x] Seam 1 tests cover all of the above.

## Comments

- The rules file has no weight field to check in `PATCH`: readings don't store a weight, and the contract's `ReadingUpdate`/`ReadingAdd` have none. The server loads the weights (for routes later) but runs no weight check.
- An updated reading is checked again as a whole, so editing one field of a reading that is still invalid elsewhere (no city, a price that doesn't fit its percentage) gets `422` pointing at that other field. A successful edit clears `rejected`.
- Link rotation is still `501` (issue 15). Edit tokens are stored apart from the alliance's tokens, so rotating won't touch them; the "survive rotation" test belongs with 15.
- `DELETE` has no `409` in the contract and is allowed while queued or processing: the job goes with the observation and `complete_job` returns false (tested).
- Prices don't apply the edit precedence yet (issue 10). Added readings have no confidence, so until then they weigh 0 in the vote.
- The observation's `cities` list stays as the worker reported it; edits that change a reading's city don't update it.
