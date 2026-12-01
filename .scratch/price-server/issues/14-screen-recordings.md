# 14 — Screen recordings

**What to build:** A member uploads a screen recording, and it's processed into one reading per (city, good) taken from the still moments of the video.
- **Check first:** OpenCV's bundled FFmpeg must decode iPhone HEVC `.mov` and Android `.mp4` recordings in the worker image, with rotation applied. If it doesn't, switch to PyAV.
- **Frame selection:**
  1. frames are sampled at `VIDEO_SAMPLE_FPS` (default 4);
  2. a sample is stable when its downscaled grayscale image barely differs from the previous sample;
  3. a stable frame gets OCR only if it clearly differs from the last frame that got OCR;
  4. above `VIDEO_MAX_OCR_FRAMES` (default 150), the stable frames that differ most from each other are kept, and the observation gets a warning.
- **Merging,** one reading per (city, good) per observation:
  - price and percentage by a confidence-weighted vote among frames, with the winning value's confidence being the highest among frames that agree (since changed: the latest frame's price wins, see the spec);
  - stock from the latest frame with a readable stock;
  - frames where the card is cut off count only when no full view of the card exists;
  - location (frame time, box) from the winning frame;
  - disagreeing frames add a warning;
  - rejected readings aren't merged, but exact repeats are dropped.
- **City:** taken only from the frame itself, never from neighbouring frames.
- **Leases:** the worker extends its job lease while processing long videos.
- **Tests:** short videos generated during the test from the tracked screenshots (still moments joined by scrolling transitions). No large video files are checked in (since then: one real 28 MB recording is part of the test data).

See the spec (stories 29–30, 33; Implementation Decisions → Worker processing (video decoding, frame selection, merging, city)).

**Blocked by:** 06 — Complete upload rules; 13 — OCR engine fallback

**Status:** done

- [x] HEVC and H.264 recordings decode in the worker image, or the decoder is switched and documented.
- [x] Only stable, new frames get OCR. A generated video with two pauses yields exactly two OCR frames.
- [x] The frame cap applies, with a warning.
- [x] A good visible in several frames produces one reading with the voted price, the latest stock and the winning frame's `frame_ms`.
- [x] Cards without a readable city in their own frame are rejected, even if neighbouring frames show the city.
- [x] A video uploaded end to end ends `done` with readings, and its prices appear in `GET /prices`.
- [x] Seam 2 tests with generated videos cover selection, merging, the city rule and schema validity of the result document.

## Comments

- Decoding: OpenCV 5.1's bundled FFmpeg in the worker image decodes HEVC `.mov` (`hvc1`, 8- and 10-bit) and H.264 `.mp4`, and applies rotation metadata with the same pixels as FFmpeg's own decoder. The decoder stays OpenCV; no PyAV. Test files were made with FFmpeg 8.1 in a throwaway container and not checked in.
- Phones record screens at a variable frame rate and may hold one frame through a still moment, so a sample is the frame shown at the sample time (the latest at or before it), not the next one. Checked in the image with a VFR H.264 file holding each still as one frame for 3 s. The generated test videos are constant-rate (OpenCV can't write VFR), so no automated test covers this path.
- Frames are compared on 96-pixel-wide grayscale thumbnails by the share of pixels whose grey level changed by more than 24: stable below 1 %, new above 1.5 %. A plain mean difference couldn't tell a list scrolled by one row (whose cards look alike at thumbnail size) from a ticking timer. The thresholds come from the tracked screenshots and generated videos; they're worth checking against real recordings, especially of animated screens.
- The video is decoded twice (choose frames on thumbnails, then read the chosen ones), so at most one full-size frame is in memory at a time.
- Rejected readings aren't merged, so a cut-off card rejected as `no_price` stays as its own rejected reading even when another frame shows the card in full.
- A merged reading's price and percentage take the highest confidence among agreeing frames separately, so their raw text may come from a different frame than the location.
- Leases were already extended for every job (issue 07).
- End to end: the Compose smoke test uploads a generated recording with `--video` (locally and in CI): `done`, 15 Boston readings, all prices in `GET /prices`.
