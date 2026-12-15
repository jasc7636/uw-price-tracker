# 05 — Uploading and "My uploads"

**What to build:** A member uploads screenshots and screen recordings from a phone or a desktop and watches each one go from waiting to processing to done or failed, without reloading. Duplicates, rejected files and a full queue are explained in plain words. They can cancel an upload that is still waiting or processing. The device remembers which uploads are theirs. See the spec, `.scratch/frontend/spec.md`, sections "API client module", "Token store module" (edit tokens), "Upload manager and status sync" and "Pages → Upload list".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** ready-for-agent

- [ ] **Adding files:**
  - a pick-files area that accepts png, jpg, webp, mp4 and mov, several at once; on a phone it opens the gallery
  - on desktop it also accepts drag and drop and a pasted screenshot
  - the AppBar Upload button opens it
- [ ] **Sending:**
  - more than 20 files are split into requests of 20, sent one after another
  - each request uses `XMLHttpRequest` and shows its own progress bar
  - upload state lives above the routes, so navigating doesn't cancel it; closing the tab while sending asks first
- [ ] **Edit tokens:** each response's `edit_token` and observations are recorded per alliance. Duplicates are recorded as not editable.
- [ ] **Per-file results:**
  - new files appear as waiting
  - duplicates say "Already uploaded" and link to the existing upload
  - rejected files give their reason in plain words (unsupported type, too large, video too long, unreadable)
- [ ] **429 `queue-full`:** the files stay selected, the wait from `Retry-After` is shown, and a Retry button counts down. There's no automatic retry.
- [ ] **The "My uploads" list** fetches the recorded IDs with `GET /observations?id=…` in chunks of 200.
  - Each row shows a thumbnail (via `?token=`), file name, status, upload and capture time, cities and reading counts.
  - Uploads that come back 404 or are missing are removed from the store. Tokens with no uploads left are dropped.
- [ ] **Status polling:** exactly one tab polls while any of my uploads are waiting or processing (3 s visible, 15 s hidden).
  - It shares the results and an "upload finished" event with the other tabs over a `BroadcastChannel`.
  - Another tab takes over when the polling tab closes.
  - Polling stops when nothing is pending.
- [ ] **Cancel** on waiting or processing rows sends `DELETE /observations/{id}` after a confirm, using the covering edit token, or the admin token.
- [ ] Failed rows show the failure reason.
- [ ] **The fake backend supports:**
  - multipart uploads, with duplicates, rejections and queue caps (429 with `Retry-After`)
  - edit-token coverage
  - status progression driven by the test clock
  - the `id` filter
  - deleting observations
- [ ] **Tests at the frontend seam cover:**
  - 23 files becoming two requests
  - edit tokens recorded and pruned
  - the duplicate and rejection messages
  - the 429 countdown and retry
  - waiting → done updating the row
  - only one of two tabs polling, with the other updated by broadcast
  - cancel
