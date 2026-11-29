# 03 — Tesseract engines (`tessdata_best`, `tessdata_fast`) and model download

**What to build:** the prototype can be run with `--engine tessdata_best` or `--engine tessdata_fast` as well as `rapidocr`, producing the same kind of output. A tesserocr adapter implements the OCR Protocol and keeps one Tesseract API instance loaded for the whole run, so nothing is reloaded per crop or per image. A model download script fetches both tessdata variants and the RapidOCR models, at pinned versions, into the git-ignored models folder, so no run downloads anything at first use. Smoke tests cover every installed engine. See the spec ("Engine comparison" user stories; Modules → ocr.tesseract; Further Notes on packaging).

**Blocked by:** 02 — Screen classification

**Status:** resolved

- [x] tesserocr adapter implementing `read_block` (page-segmentation mode 6) and `read_line` (mode 7, allowlist mapped to Tesseract's character whitelist), language `eng`, LSTM engine
- [x] Adapter applies its own grayscale + Otsu preprocessing internally
- [x] One persistent API instance per run; the tessdata folder is chosen by the engine flag
- [x] Tesseract threading capped to 1 (OpenMP thread limit)
- [x] Download script fetches pinned `tessdata_best` and `tessdata_fast` `eng.traineddata`, plus the RapidOCR models, into the models folder; the RapidOCR adapter uses the downloaded models
- [x] Whether rapidocr 3.x downloads models at first use, and whether the tesserocr wheels bundle libtesseract/tessdata on Windows and Linux, is found out and written down in the README setup notes
- [x] The engine name in every output record matches the `--engine` value
- [x] Smoke tests are parametrised over all three engines, each skipped with a clear reason when its package or model files are missing, and assert the screen type against ground truth

## Comments

**2026-11-29 — implemented** on `docs/screenshot-ocr-prototype-spec`. All 10 test images are classified correctly with `rapidocr`, `tessdata_best` and `tessdata_fast`.

- `ocr.tesseract.TesseractEngine` holds one `PyTessBaseAPI`, built with `eng` and `OEM.LSTM_ONLY` from `models/tessdata_best` or `models/tessdata_fast`. `read_block` uses PSM 6 (SINGLE_BLOCK); `read_line` uses PSM 7 (SINGLE_LINE) with the allowlist as `tessedit_char_whitelist`. Line reads also filter the output by the allowlist, as RapidOCR does, so results compare across engines. `OMP_THREAD_LIMIT=1` and `OMP_NUM_THREADS=1` are set before tesserocr loads.
- Preprocessing inside the adapter is grayscale + Otsu, plus what Tesseract needed to read the classifier's crops:
  - the threshold and the text polarity come from the crop's centre, because the button corners and ornaments skew a whole-crop Otsu;
  - dark blobs touching the crop edge are cleared;
  - small text is enlarged to a median glyph height of about 32 px (at most 4×; never shrunk);
  - single-line reads blank everything above and below the glyph band, because specks under a label pulled the baseline off;
  - everything is padded 10 px.
- `build_engine` checks that model files exist and otherwise raises `EngineUnavailable` (exit code 2) with a hint to run `scripts/download_models.py`. `RapidOcrEngine` now gets explicit `Det.model_path` / `Rec.model_path`.
- `scripts/download_models.py` (stdlib only) fetches four files at pinned versions, each checked by SHA-256: the RapidOCR v3.10.0 PP-OCRv5 mobile det and English rec models, and `eng.traineddata` from tessdata_best and tessdata_fast 4.1.0. It writes through a `.part` file and skips files that are already correct.
- Findings, written up in the README:
  - rapidocr 3.10 downloads missing models at engine construction when given only `model_root_dir`.
  - The tesserocr 2.13 wheels bundle libtesseract 5.5 and Leptonica, but no tessdata. This holds for both win_amd64 and manylinux_2_28.
  - On the Windows wheel, recognition used about one core even without the cap.
- Classifier: `_score` now compares the label with every run of whole words in the read. Tesseract reads the popup title with ornament junk around it ("oo | Products Info TNA x)"). Whole-word matching still rejects fragments ("Info") and longer words ("Sellers").
- Tests: smoke tests (Seam A) are parametrised over all three engines, each skipped with the reason and the fix when its package or model files are missing. A CLI test checks, for each engine, that the record's `engine` matches `--engine`. Another CLI test checks that missing model files give exit code 2 and download nothing. A small test keeps the download script's file list in sync with `required_model_files`.
- Code review (Standards + Spec) applied:
  - `TESSERACT_ENGINES` and `missing_model_files` are shared by the factory and the tests;
  - the duplicate error message and hashing loop are gone;
  - `MisreadingEngine` is renamed `FixedTextEngine`;
  - word-run scoring replaced a `partial_ratio` that let "Sellers" match "Sell";
  - the README's unverified Debian claim is softened.
- Note for 05: the adapter's own enlargement overlaps with the shared rescaling step. Once 05 rescales crops to a target text height, the adapter's factor should mostly come out at 1. Check that the two targets agree, so crops aren't scaled twice.
- Note for 10: check in the Docker image whether Debian's libtesseract uses OpenMP and whether the thread cap is effective there.
- Classification takes about 30–40 ms per image with tessdata_fast and 45–90 ms with tessdata_best on Windows. Engine load takes about 50 ms (fast) and 130 ms (best).
