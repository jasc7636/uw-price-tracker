# 01 — The worker saves pictures of a recording's frames, and the API serves them

**What to build:** Once a recording was read, every frame that one of its readings points to can be loaded as a small JPEG, at an address of its own. The pictures are made while the recording is read, from frames that are decoded anyway. If one can't be saved, only the picture is missing: the readings are stored all the same. See the spec, `.scratch/recording-frames/spec.md`, sections "The pictures", "Files", "Worker", "Compose" and "API contract".

The web app doesn't change yet, and the boxes of the readings stay in the pixels of the full-size frame. Ticket 03 converts them together with the page, because the page draws them on the full-size video until then.

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

**Worker**

- [ ] After a job, there is exactly one picture for each frame that a reading of the final result points to, rejected readings included, and none for other frames that were read.
- [ ] A picture is named `<observation id>_<frame_ms>ms.jpg` and is next to the recording.
- [ ] It is a JPEG at quality 60 whose shorter side is at most 720 pixels, for upright and sideways recordings. A smaller frame isn't enlarged.
- [ ] It shows the frame that the reading comes from.
- [ ] The OCR still reads the full-size frame, and the check against the real recording's ground truth passes. The video isn't decoded a third time.
- [ ] The pictures are in place before the job is completed. Each is written to a temporary file first, one that the existing cleanup recognises, and then renamed.
- [ ] With a media folder that can't be written to, the job is still done with all its readings, and the log has a warning with the job's IDs.
- [ ] The worker doesn't create a missing alliance folder.
- [ ] A job that is done twice ends with the same pictures, and leaves no temporary files.
- [ ] Screenshots and failed jobs leave no pictures.

**Server and contract**

- [ ] The contract has `GET /observations/{oid}/frames/{frame_ms}`, and the generated server code and API types are regenerated.
- [ ] It serves the picture as `image/jpeg` to members and admins of the alliance, with the token in the header or in the address.
- [ ] An unchanged picture is answered with `304`. The caching headers are those of the media operation.
- [ ] `404` for another alliance's observation, a time without a picture, a screenshot, and a picture missing on the disk. `401` without a valid token, `400` for a time that isn't a number.
- [ ] The media operation still serves recordings, with `Range`.

**Running stack**

- [ ] The worker's media folder is writable in the Compose file, and the comments there say so.
- [ ] The smoke test with a recording loads the picture of one of its readings, and it is a JPEG.
- [ ] The READMEs of the worker and the server, and the main README where it describes the media folder or addresses with a token, are updated.
