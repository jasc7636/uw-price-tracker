# 07 — Upload detail (read-only)

**What to build:** Opening an upload shows its media next to every reading taken from it.

- Selecting a reading boxes it on the image or the right video frame, and tapping a box selects its reading.
- Every reading shows what the OCR read, its status and its warnings.
- The page works on a phone first and uses two columns on a desktop.

This is the lineage end point the source sheet links to. See the spec, `.scratch/frontend/spec.md`, section "Pages → Upload detail and editor".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** ready-for-agent

- [ ] `/uploads/:id` loads `GET /observations/{id}` and shows the file name, kind, status, upload and capture time, cities and screens.
- [ ] **Layout:**
  - **Phone:** the media on top at a capped height, opening the full-size lightbox, with reading cards below.
  - **From lg:** the media on the left, kept in view, and the readings on the right.
- [ ] **Each reading shows:**
  - city, good, price, %, stock (sold out, unknown), and its status (agrees, disagrees, rejected with reason, from an earlier cycle)
  - corrected by uploader or admin
  - card cut off
  - warnings
  - the OCR's raw text and confidence per field
- [ ] **Selection works both ways:** selecting a reading boxes it on the media with the others dimmed, and tapping a box selects its reading.
- [ ] **Videos:** the media follows the selected reading's `frame_ms`, and a frame strip groups the readings by frame.
- [ ] `?reading=<id>` preselects and scrolls to that reading.
- [ ] Readings added by hand (no location) are listed and marked as added, with no box.
- [ ] A collapsed details section shows processing time and each field's OCR engine.
- [ ] **Unusual states:** a queued or processing upload shows its state. A failed one shows its error. A missing media file says so.
- [ ] **Tests at the frontend seam cover:**
  - selection from a reading
  - selection from a box
  - `?reading=` preselecting
  - a video reading selecting its frame time
  - rejected and expired readings labelled
  - a 404 upload message
