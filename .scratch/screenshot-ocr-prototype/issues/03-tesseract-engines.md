# 03 — Tesseract engines (`tessdata_best`, `tessdata_fast`) and model download

**What to build:** the prototype can be run with `--engine tessdata_best` or `--engine tessdata_fast` as well as `rapidocr`, producing the same kind of output. A tesserocr adapter implements the OCR Protocol and keeps one Tesseract API instance loaded for the whole run, so nothing is reloaded per crop or per image. A model download script fetches both tessdata variants and the RapidOCR models, at pinned versions, into the git-ignored models folder, so no run downloads anything at first use. Smoke tests cover every installed engine. See the spec ("Engine comparison" user stories; Modules → ocr.tesseract; Further Notes on packaging).

**Blocked by:** 02 — Screen classification

**Status:** ready-for-agent

- [ ] tesserocr adapter implementing `read_block` (page-segmentation mode 6) and `read_line` (mode 7, allowlist mapped to Tesseract's character whitelist), language `eng`, LSTM engine
- [ ] Adapter applies its own grayscale + Otsu preprocessing internally
- [ ] One persistent API instance per run; the tessdata folder is chosen by the engine flag
- [ ] Tesseract threading capped to 1 (OpenMP thread limit)
- [ ] Download script fetches pinned `tessdata_best` and `tessdata_fast` `eng.traineddata`, plus the RapidOCR models, into the models folder; the RapidOCR adapter uses the downloaded models
- [ ] Whether rapidocr 3.x downloads models at first use, and whether the tesserocr wheels bundle libtesseract/tessdata on Windows and Linux, is found out and written down in the README setup notes
- [ ] The engine name in every output record matches the `--engine` value
- [ ] Smoke tests are parametrised over all three engines, each skipped with a clear reason when its package or model files are missing, and assert the screen type against ground truth
