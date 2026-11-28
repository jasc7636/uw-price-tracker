# 01 — Walking skeleton: CLI → Pipeline → RapidOCR → JSON Lines

**What to build:** the thinnest end-to-end path through the prototype. Running `python -m uncharted_waters_ocr --engine rapidocr FILE [FILE ...]` loads OpenCV and the RapidOCR engine once, runs every image through a `Pipeline` object, and writes one JSON line per image. Each line has file, engine, `screen = "unknown"` (classification comes in 02), empty item lists, warnings, errors and per-stage timings. Unreadable files become error records and the batch continues. This ticket establishes the package, the OCR Protocol, the result schema and the test harness that every later slice builds on. See the spec ("Implementation Decisions" → Overall shape, Modules, OCR engine Protocol, Result schema).

**Blocked by:** None — can start immediately

**Status:** resolved

- [x] Package `uncharted_waters_ocr` installable into a local venv from `pyproject.toml` (`requires-python >= 3.12`), with optional extras `rapidocr` and `tesseract` (the tesseract extra may be declared but not yet used) and core dependencies opencv-python-headless, numpy, pydantic, rapidfuzz
- [x] OCR engine Protocol with `read_block(image) -> list[TextLine]` and `read_line(image, allowlist) -> TextLine | None`, plus an engine name; TextLine carries text, box relative to the crop, and confidence normalised to 0–1
- [x] RapidOCR adapter implementing the Protocol: mobile detection model, English recognition model, angle classifier off; `read_line` runs recognition only and applies the allowlist by filtering the output
- [x] `Pipeline` is built once with an engine and exposes "process one image path → ImageResult"; any exception for one image becomes an error result
- [x] Pydantic result schema per the spec (record, market card, popup city row, priced goods); unused parts may stay empty in this ticket
- [x] CLI: `--engine` is required (choices `rapidocr`, `tessdata_best`, `tessdata_fast`; the Tesseract choices may exit with a clear "not yet available" error), only explicit file paths, `-o` output file, `-v` verbose logging to stderr, `--debug-dir` accepted (it may write an un-annotated copy for now)
- [x] JSON Lines on stdout (or the `-o` file), logs on stderr only; exit code non-zero if any image failed
- [x] Timings in ms for load, classify, segment, ocr and total in every record
- [x] OpenCV and onnxruntime thread counts capped to 1
- [x] The 10 example images copied into the tracked test-images folder (`tests/imgs`); the ground-truth folder (`tests/ground_truth`) created with one file per image (file name only for now)
- [x] `.gitignore` gains entries for the models folder, debug output and result `*.jsonl` files
- [x] CLI subprocess test: one JSON line per input; refuses to run without `--engine`; a missing or corrupt file gives an error record and a non-zero exit
- [x] Pipeline smoke test runs every test image through the RapidOCR pipeline without crashing, and is skipped with a reason if RapidOCR isn't installed

## Comments

**2026-11-29 — implemented** on `docs/screenshot-ocr-prototype-spec`, including the code-review fixes. 14 tests pass; mypy strict is clean.

- RapidOCR uses PP-OCRv5: the mobile detection model (`ch_PP-OCRv5_det_mobile`) and the English mobile recognition model (`en_PP-OCRv5_rec_mobile`).
- RapidOCR still downloads its models into `./models/rapidocr` on first use. Ticket 03 adds the pre-fetch script.
- The OpenCV thread cap is set in `build_engine`. A caller that constructs an engine directly doesn't get it.
- Added beyond the ticket: mypy (`dev` extra), a README setup section, an engine warm-up at load, and exit code 2 for setup errors.
