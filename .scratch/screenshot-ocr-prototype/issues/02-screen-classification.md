# 02 — Screen classification (purchase / sell / products_info / unknown)

**What to build:** every output record reports which screen the image shows. Computer vision finds candidate regions at any resolution, aspect ratio or margin: the title bar of the Products Info popup, and the two gold Purchase/Sell buttons in the bottom band. OCR then confirms the labels ("Products Info"; "Purchase" + "Sell"). On market screens, the active tab is the brighter, more saturated button. Images that match neither are reported as `unknown` with an explanatory warning. With `--debug-dir`, the detected regions and the decision are drawn on an annotated copy. See the spec ("Screen classification" user stories; Modules → screens.classifier).

**Blocked by:** 01 — Walking skeleton

**Status:** ready-for-agent

- [ ] `screen` is set to `purchase`, `sell`, `products_info` or `unknown` for every image
- [ ] Classification works on all test images: 1080 px, 888 px and 592 px wide, with and without rounded corners or a home bar
- [ ] CV locates candidates; OCR via the engine Protocol confirms them (no fixed screen fractions)
- [ ] Active tab is decided by brightness/saturation of the two buttons
- [ ] `unknown` results include a warning explaining what wasn't found
- [ ] Classification time is reported in the `classify` timing
- [ ] `--debug-dir` writes an annotated image showing the popup title bar or the button boxes, and the chosen screen type
- [ ] Ground-truth files hold the expected screen type for every test image
- [ ] Smoke test asserts the screen type matches ground truth for every test image with RapidOCR
