# 04 — The upload lists show a recording's first picture

**What to build:** In "My uploads" and "All uploads", a recording has a small picture of its first frame with readings, so that members recognise it. With this, no page of the web app loads an original recording any more. See the spec, `.scratch/recording-frames/spec.md`, sections "API contract" (`preview_url`), "Web app" and "Fake backend".

**Blocked by:** 03 — A recording's page shows the pictures instead of the video

**Status:** ready-for-agent

- [ ] The contract has `preview_url` in the observation summary, and so in the observation too. The generated server code and API types are regenerated.
- [ ] It is the address of the picture of the earliest frame that a reading points to, rejected readings included.
- [ ] It is null for screenshots, for recordings that are waiting, being read or failed, and for recordings without a reading that has a frame.
- [ ] The address works as it is given, with the token added. The disk isn't looked at for it.
- [ ] A recording in the lists shows this picture, loaded only when its row comes near the screen. Without one, or when it can't be loaded, it has the film icon.
- [ ] A recording that is read while the list is open gets its picture without a reload.
- [ ] The lists never ask for an original recording. Screenshots still show their original image.
- [ ] The fake backend fills `preview_url` in the same way.
- [ ] The smoke test with a recording loads its `preview_url`, and it is a JPEG.
- [ ] The READMEs of the server and the frontend are updated.
