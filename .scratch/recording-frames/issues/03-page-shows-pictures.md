# 03 — A recording's page shows the pictures instead of the video

**What to build:** A member who opens a recording, or looks up where a price comes from, sees the frame of the reading at once, as a small picture with the reading boxed at the right place. The browser never loads the recording itself there, so it doesn't matter whether it could play it. See the spec, `.scratch/recording-frames/spec.md`, sections "Worker" (the boxes), "API contract" (`bbox`), "Web app" and "Fake backend".

The worker's boxes and the page change in one ticket: each alone would draw the boxes in the wrong place.

**Blocked by:** 01 — The worker saves pictures of a recording's frames, and the API serves them

**Status:** ready-for-agent

**The boxes**

- [ ] The boxes of a recording's readings are stored in the pixels of the saved picture, rounded and inside the picture. A test shows that a reading's box lies on its card in the picture.
- [ ] They stay as they are for frames that weren't made smaller, and for screenshots.
- [ ] The descriptions of `bbox` in the contract and in the result-document schema, with all its copies, say so. The schema's structure doesn't change.

**The page and the price source**

- [ ] A recording shows the picture of its first frame with readings, and follows the selected reading and the chosen frame. Boxes can be tapped, and the picture opens at full size, as before.
- [ ] Only the picture of the frame shown is asked for, and the original recording never is.
- [ ] Without a picture, the page says why:
  - waiting or being read: the pictures come once the recording was read
  - read without a reading that has a frame, or failed: there are no pictures of this recording
  - a picture that can't be loaded: "The picture is not available."
- [ ] In each case, the readings that there are can still be viewed and corrected.
- [ ] Once a waiting recording was read, its picture shows without a reload.
- [ ] Whether a recording's pictures are shown doesn't depend on `media_url`.
- [ ] Screenshots look and behave as before.
- [ ] The code that loads a video and takes pictures of it is removed, with its test helper.

**Fake backend and documentation**

- [ ] The fake backend serves the pictures, in a size that matches the boxes of its readings. In the mocked development mode, a recording shows the right frame for each reading.
- [ ] The frontend README describes the pictures, and no longer says that the mocked mode always shows a recording's first frame. The worker README describes the boxes.

**Note:** recordings that were read by a version without this ticket have boxes in the full-size pixels. Don't deploy 01 without 03.
