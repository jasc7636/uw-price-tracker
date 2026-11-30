# 14 — Screen recordings

**What to build:** A member uploads a screen recording, and it's processed into one reading per (city, good) taken from the still moments of the video.
- **Check first:** OpenCV's bundled FFmpeg must decode iPhone HEVC `.mov` and Android `.mp4` recordings in the worker image, with rotation applied. If it doesn't, switch to PyAV.
- **Frame selection:**
  1. frames are sampled at `VIDEO_SAMPLE_FPS` (default 4);
  2. a sample is stable when its downscaled grayscale image barely differs from the previous sample;
  3. a stable frame gets OCR only if it clearly differs from the last frame that got OCR;
  4. above `VIDEO_MAX_OCR_FRAMES` (default 150), the stable frames that differ most from each other are kept, and the observation gets a warning.
- **Merging,** one reading per (city, good) per observation:
  - price and percentage by a confidence-weighted vote among frames, with the winning value's confidence being the highest among frames that agree;
  - stock from the latest frame with a readable stock;
  - frames where the card is cut off count only when no full view of the card exists;
  - location (frame time, box) from the winning frame;
  - disagreeing frames add a warning;
  - rejected readings aren't merged, but exact repeats are dropped.
- **City:** taken only from the frame itself, never from neighbouring frames.
- **Leases:** the worker extends its job lease while processing long videos.
- **Tests:** short videos generated during the test from the tracked screenshots (still moments joined by scrolling transitions). No large video files are checked in.

See the spec (stories 29–30, 33; Implementation Decisions → Worker processing (video decoding, frame selection, merging, city)).

**Blocked by:** 06 — Complete upload rules; 13 — OCR engine fallback

**Status:** ready-for-agent

- [ ] HEVC and H.264 recordings decode in the worker image, or the decoder is switched and documented.
- [ ] Only stable, new frames get OCR. A generated video with two pauses yields exactly two OCR frames.
- [ ] The frame cap applies, with a warning.
- [ ] A good visible in several frames produces one reading with the voted price, the latest stock and the winning frame's `frame_ms`.
- [ ] Cards without a readable city in their own frame are rejected, even if neighbouring frames show the city.
- [ ] A video uploaded end to end ends `done` with readings, and its prices appear in `GET /prices`.
- [ ] Seam 2 tests with generated videos cover selection, merging, the city rule and schema validity of the result document.
