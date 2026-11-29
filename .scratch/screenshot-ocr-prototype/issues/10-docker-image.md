# 10 — Docker image for Linux runs and engine comparison

**What to build:** a developer can build one Docker image and run the prototype and the scoring script on Linux, the production platform, to get representative accuracy, timing and RAM figures for each engine. The image is Debian slim with pinned Tesseract, both tessdata variants and the RapidOCR models built in at build time; no run downloads anything. See the spec (Overall shape → Dockerfile; Further Notes on timing figures).

**Blocked by:** 03 — Tesseract engines; 06 — Scoring script

**Status:** resolved

- [x] Dockerfile based on Debian slim with the package and both extras installed; Tesseract and tessdata versions pinned to the same files the download script uses
- [x] Models are fetched at image build time; a run with networking disabled succeeds
- [x] The container runs the CLI for each engine against the tracked test images (mounted or copied) and writes JSON Lines output to a mounted folder
- [x] The container can run the scoring script on those outputs
- [x] README documents building the image, running the three engines, scoring them, and measuring peak RAM per engine
- [x] Smoke tests pass inside the container for all three engines
