# 06 — Complete upload rules

**What to build:** Uploads enforce every agreed limit with a clear per-file reason, recognise duplicates, and get the right capture time. Files left behind by interruptions are cleaned up.
- **Header-only checks**, without FFmpeg:
  - image dimensions from PNG, JPEG and WebP headers, compared against `UPLOAD_MAX_DIMENSION` on the longer side;
  - video duration and resolution from the MP4/MOV header boxes, against `UPLOAD_MAX_VIDEO_SECONDS` and `UPLOAD_MAX_DIMENSION`;
  - per file `UPLOAD_MAX_FILE_BYTES`, and per request `UPLOAD_MAX_REQUEST_BYTES` (exceeding the request limit gives 413), with at most 20 files per request.
- **Per-file errors:** `unsupported_media_type`, `file_too_large`, `video_too_long`, `unreadable` (headers can't be parsed). A rejected file gets no observation.
  - The request is 202 if at least one file was accepted. Otherwise it gets 400, 413 or 415.
- **Duplicates:** a unique key on (alliance, file hash). A duplicate returns the existing observation with `duplicate: true` and `editable: false`, stores nothing new and creates no job.
- **`captured_at`** from EXIF (images) or the creation time in the video header, else the upload time.
  - *Decided during implementation:* the file-name pattern (`Screenshot_YYYYMMDD-HHMMSS`) is not used. Android writes it in the phone's local time, whose zone the server can't know, so it could put readings into the wrong price cycle.
- **Videos** that pass the checks are stored and queued like images. Processing them is ticket 14.
- **Cleanup job:** periodically removes media files without an observation and stale temporary files older than about an hour.

See the spec (stories 14–19, 24, 73; Implementation Decisions → Upload intake, Upload rules, Configuration).

**Blocked by:** 05 — Tracer bullet: screenshot upload to price

**Status:** done

- [x] Each limit is configurable by its environment variable with the spec's default.
- [x] Oversized, overlong, too-large-in-pixels, unknown-type and unparseable files each get their specific error. Good files in the same request are still accepted.
- [x] A request over the total size limit gets 413 without reading the whole body.
- [x] Re-uploading the same file returns the existing observation as a duplicate and creates no job.
- [x] `captured_at` comes from EXIF, video metadata or upload time, in that order (not the file name, see above). Tests cover each source.
- [x] A rotated JPEG is judged by its longer side.
- [x] The cleanup job removes orphaned and stale temporary files and never touches files that have an observation.
- [x] Seam 1 tests cover every rule above with small generated test files.
