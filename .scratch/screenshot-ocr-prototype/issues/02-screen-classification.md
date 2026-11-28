# 02 — Screen classification (purchase / sell / products_info / unknown)

**What to build:** every output record reports which screen the image shows. Computer vision finds candidate regions at any resolution, aspect ratio or margin: the title bar of the Products Info popup, and the two gold Purchase/Sell buttons in the bottom band. OCR then confirms the labels ("Products Info"; "Purchase" + "Sell"). On market screens, the active tab is the brighter, more saturated button. Images that match neither are reported as `unknown` with an explanatory warning. With `--debug-dir`, the detected regions and the decision are drawn on an annotated copy. See the spec ("Screen classification" user stories; Modules → screens.classifier).

**Blocked by:** 01 — Walking skeleton

**Status:** resolved

- [x] `screen` is set to `purchase`, `sell`, `products_info` or `unknown` for every image
- [x] Classification works on all test images: 1080 px, 888 px and 592 px wide, with and without rounded corners or a home bar
- [x] CV locates candidates; OCR via the engine Protocol confirms them (no fixed screen fractions)
- [x] Active tab is decided by brightness/saturation of the two buttons
- [x] `unknown` results include a warning explaining what wasn't found
- [x] Classification time is reported in the `classify` timing
- [x] `--debug-dir` writes an annotated image showing the popup title bar or the button boxes, and the chosen screen type
- [x] Ground-truth files hold the expected screen type for every test image
- [x] Smoke test asserts the screen type matches ground truth for every test image with RapidOCR

## Comments

**2026-11-29 — implemented** on `docs/screenshot-ocr-prototype-spec`. All 10 test images are classified correctly with RapidOCR.

- `screens.classifier.classify(image, engine)` returns the screen, the regions it examined (box, OCR text, confirmed, active) and warnings. The Pipeline times it as `classify` and turns the regions into debug overlays.
- Popup: a navy HSV mask with a flat closing kernel (so the bar doesn't merge with cards scrolled up under it); a solid, wide bar is a candidate. The gold close button cuts off the navy area, so the bar is read from its left edge to the image's right edge. `read_line` must then fuzzy-match "Products Info" (score ≥ 75).
- Market: a gold HSV mask in the lower third of the image, opened to cut thin borders and ornaments. The best pair of side-by-side, same-size, button-shaped blobs is read with `read_line`; they must read "Purchase" and "Sell". The active tab has the higher mean S + V over its gold pixels: about 280 vs 210 on every test image. A gap under 20 adds an "active tab uncertain" warning.
- `DebugSink.write` now takes overlays and a caption. `debug.classification_overlays` draws confirmed regions in green (active tab thicker) and rejected candidates in red.
- Tests (Seam A): screen type vs ground truth for all 10 images, a noise image → `unknown` + warning, a stub engine whose misreads give `unknown` with the misread text in the warning, and an annotated debug image.
- Code review (Standards + Spec) applied: dropped the centred-popup assumption, added the uncertain-tab warning, moved overlay styling into `debug`, made `Region.label` a `Literal` (with `confirmed` derived from it), and tested the label-mismatch paths.
- Known limit: buttons are only searched in the lower third of the image. A capture with a very tall bottom margin would miss them.
- Finding for later tickets: RapidOCR's detector runs with `limit_type=min, limit_side_len=736`, so `read_block` on a small crop upscales it heavily. A 56 px title strip took ~1 s. The classifier avoids `read_block`; card reading (05/08) should check this, e.g. via preprocessing or the detector limits.
- Classification takes ~65–100 ms per image on Windows.
