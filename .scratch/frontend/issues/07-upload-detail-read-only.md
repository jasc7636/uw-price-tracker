# 07 — Upload detail (read-only)

**What to build:** Opening an upload shows its media next to every reading taken from it.

- Selecting a reading boxes it on the image or the right video frame, and tapping a box selects its reading.
- Every reading shows what the OCR read, its status and its warnings.
- The page works on a phone first and uses two columns on a desktop.

This is the lineage end point the source sheet links to. See the spec, `.scratch/frontend/spec.md`, section "Pages → Upload detail and editor".

**Blocked by:** 03 — Access: links, tokens and the landing page

**Status:** done

- [x] `/uploads/:id` loads `GET /observations/{id}` and shows the file name, kind, status, upload and capture time, cities and screens.
- [x] **Layout:**
  - **Phone:** the media on top at a capped height, opening the full-size lightbox, with reading cards below.
  - **From lg:** the media on the left, kept in view, and the readings on the right.
- [x] **Each reading shows:**
  - city, good, price, %, stock (sold out, unknown), and its status (agrees, disagrees, rejected with reason, from an earlier cycle)
  - corrected by uploader or admin
  - card cut off
  - warnings
  - the OCR's raw text and confidence per field
- [x] **Selection works both ways:** selecting a reading boxes it on the media with the others dimmed, and tapping a box selects its reading.
- [x] **Videos:** the media follows the selected reading's `frame_ms`, and a frame strip groups the readings by frame.
- [x] `?reading=<id>` preselects and scrolls to that reading.
- [x] Readings added by hand (no location) are listed and marked as added, with no box.
- [x] A collapsed details section shows processing time and each field's OCR engine.
- [x] **Unusual states:** a queued or processing upload shows its state. A failed one shows its error. A missing media file says so.
- [x] **Tests at the frontend seam cover:**
  - selection from a reading
  - selection from a box
  - `?reading=` preselecting
  - a video reading selecting its frame time
  - rejected and expired readings labelled
  - a 404 upload message

## Comments

**Done** in the commit "feat: the page of one upload, read-only", review fixes included, on `feature/frontend`. Typecheck, style-token check, 206 tests and the build pass. Also checked in a browser at phone and desktop width, against the fake backend. Not tried against the real server.

- The selected reading is in the address (`?reading=`), replaced with each selection. On a phone, selecting a reading in the list scrolls back up to the media; tapping a box scrolls to the reading.
- **Fixed on the way, in the source sheet too:** a recording often showed the frame before the one that was read, because `frame_ms` is rounded.
- **`npm run dev:mock` can't show the frames of a recording:** a `<video>` can't seek in a service worker's answer, so it always shows the first frame. Seeking was checked in the browser with the same file as a blob instead.
- **In the test recording**, Chrome shows an older picture from about 3:09.7 to 3:10.4, so the boxes of frame 3:10.2 are on the wrong picture there. OpenCV decodes the same stretch correctly. The app asks for the right time.
- **Beyond the ticket:** a waiting or processing upload of this device loads its readings by itself; others have "Check again".
- **For ticket 08:** a click anywhere on a `ReadingCard` selects it, and on a phone that scrolls to the media. Inputs in the card must not do that.
