# Spec: Screenshot OCR prototype (`uncharted_waters_ocr`)

Status: ready-for-agent

## Problem Statement

I collect screenshots of the in-game market from different devices: Android 1080×2340 screenshots, iPhone screen-recording frames at 888 px and 592 px wide, some with rounded corners and a home bar. Each screenshot shows a city's goods with prices, or the "Products Info" popup that lists several cities' goods. Today I have to read every price off the screenshots by hand, which is slow and error-prone. Prices change constantly, so the data goes stale before I'm done.

I want a program that reads these screenshots and gives me structured price data. It will later become part of a Linux server API, so I need to know which OCR engine (RapidOCR or Tesseract) gives the best accuracy for its RAM and CPU cost. And I need to be able to swap engines and compare them on the same images.

Screenshot layouts vary: different aspect ratios, margins and slightly different proportions. Fixed pixel positions and fixed-ratio normalisation are therefore not reliable, and neither is a template-based digit reader that assumes one font size.

## Solution

A single-threaded Python command-line prototype that accepts one or more screenshot files. It loads OpenCV and one chosen OCR engine **once**, then processes every image and outputs one JSON record per image. Each record says:

- which screen the image shows: Purchase tab, Sell tab, Products Info popup, or unknown;
- the city;
- every readable item card or popup goods entry, with item name, price, price percentage and (for market cards) weight. On the Purchase tab it also gives stock and sold-out status.

Every name keeps both the raw OCR text and the validated match from the known lists of cities and goods. Cut-off cards are still reported, with whatever fields are readable, and marked as partial. Each record carries per-stage timings, so the engines can be compared on speed as well as accuracy.

The OCR engine is chosen by a required command-line flag: `rapidocr`, `tessdata_best` or `tessdata_fast`. All engines implement one Python Protocol, so they can be swapped freely. A scoring script compares an output file against hand-labelled ground truth. An optional debug directory receives annotated images showing what was detected.

## User Stories

### Running the program

1. As a developer, I want to pass several screenshot paths in one command, so that a batch is processed without restarting the program.
2. As a developer, I want OpenCV and the OCR engine initialised only once per run, so that processing many images doesn't repeat the load cost.
3. As a developer, I want to choose the OCR engine with a required `--engine` flag (`rapidocr`, `tessdata_best`, `tessdata_fast`), so that every run states which engine produced its output.
4. As a developer, I want the program to refuse to run without `--engine`, so that I can't accidentally mix up comparison outputs.
5. As a developer, I want only explicit file paths accepted as inputs, so that input handling is simple and predictable.
6. As a developer, I want one JSON object per image written as JSON Lines to stdout, so that I can pipe or stream results.
7. As a developer, I want an `-o` option to write the JSON Lines to a file instead, so that I can keep per-engine result files for scoring.
8. As a developer, I want logs and progress on stderr only, so that stdout stays valid JSON Lines.
9. As a developer, I want a `-v` option for verbose logging (stage timings, raw OCR lines), so that I can diagnose bad extractions.
10. As a developer, I want an unreadable or corrupt image to produce an error record without stopping the batch, so that one bad file doesn't lose the rest.
11. As a developer, I want a non-zero exit code when any image failed, so that scripts and CI notice failures.
12. As a developer, I want the program to run the same on Windows and Linux, so that I can work on Windows and deploy on Linux.
13. As a developer, I want a Docker image (Debian slim, pinned Tesseract and tessdata) to run the prototype in, so that timing and RAM comparisons reflect the Linux production environment.

### Screen classification

14. As a user, I want each image classified as `purchase`, `sell`, `products_info` or `unknown`, so that I know what kind of data the record contains.
15. As a user, I want the Products Info popup recognised by finding its title bar with computer vision and confirming the text "Products Info" by OCR, so that classification works at any resolution.
16. As a user, I want the market screen recognised by finding the two gold Purchase/Sell buttons in the bottom band by colour and confirming their labels by OCR, so that the tab is detected reliably.
17. As a user, I want the active tab decided by which button is brighter and more saturated, so that Purchase and Sell screens are told apart.
18. As a user, I want images that match neither screen reported as `unknown` with an explanation, so that I can see which inputs weren't understood.

### Market screen (Purchase / Sell)

19. As a user, I want the city name read from the title plate at the top left of the header, so that each set of prices is tied to a city.
20. As a user, I want the city reported both as raw OCR text and as a validated match from the known city list, so that I can trust the match and still see OCR errors.
21. As a user, I want the validated city to be null when no city scores at least 80, so that the program never reports a wrong city with false confidence.
22. As a user, I want item cards found by their colour and outline, whatever the screen size, margins or proportions, so that screenshots from different devices all work.
23. As a user, I want grids with an odd number of cards (a single card in the last row) handled, so that no card is missed.
24. As a user, I want the item name, price, price percentage and weight read from every card, so that I get the core price data.
25. As a user, I want item names reported as raw OCR text and as a validated match from the 20 known goods, using the same 80-score rule as cities, so that misreadings like "Diarnonds" still resolve to Diamonds.
26. As a user, I want price lines recognised even when the label is slightly misread (e.g. "Prlce"), so that one OCR mistake doesn't lose the field.
27. As a user, I want digit lookalikes (O→0, l→1) corrected only inside number fields, so that numbers are fixed without corrupting names.
28. As a user, I want fields assigned by line order when labels are unreadable, so that cards are still parsed in the worst case.
29. As a user, I want the Sell tab's Profit line recognised and ignored, so that it isn't mistaken for price or weight.
30. As a user, I want stock read from the number on the item icon on the Purchase tab, so that I know how much is available.
31. As a user, I want stock values with K/M suffixes turned into integers (45.812K → 45812, 19.83K → 19830), so that stock can be compared numerically.
32. As a user, I want "Sold out" detected from red text on the icon, reported as `sold_out = true` and `stock = 0`, so that unavailable goods are clearly marked.
33. As a user, I want stock and sold-out to be absent or null on the Sell tab, so that the number of goods I own isn't mistaken for market stock.

### Partial cards

34. As a user, I want cards cut off at the top or bottom of the scroll area still reported with whatever fields are readable, so that I don't lose valid prices (e.g. a card whose name is hidden but whose price is visible).
35. As a user, I want such cards marked `partial`, so that I can treat their data with caution.
36. As a user, I want a card dropped only when neither its name nor its price can be read, so that the output contains no empty entries.
37. As a user, I want no guessing of item names from other fields (weights aren't unique; Agate and Firearms are both 100), so that the output never contains invented data.

### Products Info popup

38. As a user, I want every city card in the popup found and its city name read and validated with the same raw/matched/80 rule, so that popup data is tied to cities.
39. As a user, I want only **priced** goods reported from the popup (item raw/matched, price, price percentage), so that the output holds only actual prices.
40. As a user, I want "Specialties" cells and empty "Shareable goods" placeholders skipped, so that the output contains no non-price noise.
41. As a user, I want expanded city cards with several rows of goods handled by finding every goods cell generically, so that more than two goods per city are captured.
42. As a user, I want city rows cut off by scrolling handled with the same partial rules as market cards, so that the behaviour is consistent.

### Validation

43. As a user, I want plausibility checks (positive integers, percentage within a plausible range) to add warnings to fields, so that likely misreadings stand out.
44. As a user, I want a hardcoded item table with weight and base price, empty for now, so that I can fill it in later without changing the pipeline.
45. As a user, once the item table is filled in, I want a warning when a card's weight doesn't match the item, so that misreadings or wrong item matches are flagged.
46. As a user, once the item table is filled in, I want a warning when price isn't within ±2% of base price × percentage / 100, so that digit errors are caught.
47. As a user, I want validation never to change values, only add warnings, so that the output always reflects what was read.
48. As a user, I want a per-field OCR confidence in the output, so that I can filter or weight uncertain values.

### Engine comparison

49. As a developer, I want RapidOCR and Tesseract behind one OCR Protocol, so that I can swap them without touching the pipeline.
50. As a developer, I want RapidOCR configured with the mobile detection model, the English recognition model and no angle classifier, so that it is light and makes fewer digit/letter confusions.
51. As a developer, I want Tesseract driven through a single persistent tesserocr API instance, so that the engine isn't reloaded per crop or per image.
52. As a developer, I want both `tessdata_best` and `tessdata_fast` downloaded and pinned, selectable through the engine flag, so that I can compare accuracy against speed.
53. As a developer, I want model files fetched by a setup script and in the Docker build, never at the first request, so that runs are reproducible and work offline.
54. As a developer, I want each record to report timings in ms for load, classify, segment, OCR and total, so that I can compare engine speed per image.
55. As a developer, I want a scoring script that compares a JSON Lines output against ground truth and reports per-field accuracy (screen, city, item name, price, percentage, weight, stock, sold-out), cards found/missed and mean time per image, so that I can rank the engines objectively.
56. As a developer, I want hand-labelled ground-truth files for all example images that I can review, so that scoring is based on verified truth.

### Debugging

57. As a developer, I want an optional `--debug-dir` that writes an annotated copy of each image (header/city box, tab buttons, card and row boxes in green for complete and orange for partial, field crops, recognised values), so that I can see and tune segmentation.
58. As a developer, I want debug output off by default, so that normal runs pay no extra cost.

### Path to the API

59. As a backend developer, I want the pipeline usable as a library object (build once with an engine, call it per image, get a typed result), so that the later server API can wrap it directly.
60. As a backend developer, I want the result schema defined as pydantic models, so that the API can reuse it for request and response validation.
61. As a backend developer, I want each engine installable as an optional extra, so that production installs only the engine it uses.

## Implementation Decisions

### Overall shape
- One Python package, `uncharted_waters_ocr`, using a src layout, `pyproject.toml` and a local virtual environment. `requires-python >= 3.12`. Development machine runs Python 3.14; every dependency has 3.14 wheels.
- Optional extras: `rapidocr` (rapidocr 3.x + onnxruntime) and `tesseract` (tesserocr). Core dependencies: opencv-python-headless, numpy, pydantic, rapidfuzz.
- Entry point: `python -m uncharted_waters_ocr --engine {rapidocr,tessdata_best,tessdata_fast} [--debug-dir DIR] [-o OUT.jsonl] [-v] FILE [FILE ...]`.
- Single-threaded. Thread counts in OpenCV, onnxruntime and Tesseract are capped to 1, so that the timing figures carry over to a server with one worker per process.
- Cross-platform code, plus a Dockerfile (Debian slim, pinned Tesseract, both tessdata variants and RapidOCR models baked in) for Linux runs and for the official timing comparison.

### Modules
- **cli:** argument parsing, engine construction, per-file loop, writing JSON Lines, exit code. Contains no image logic.
- **pipeline:** the main seam. A `Pipeline` is built once with an `OcrEngine` (and optional debug sink) and exposes "process one image path → ImageResult". It runs load → classify → segment → preprocess → OCR → parse → validate and records per-stage timings. Exceptions in one image become an error result.
- **screens.classifier:** CV candidate search (popup title bar; gold buttons in the bottom band), OCR confirmation of "Products Info" / "Purchase" + "Sell", and active-tab choice by brightness/saturation. Returns `purchase | sell | products_info | unknown`.
- **screens.market:** finds the city title plate and item cards by colour and contour within the region each is expected in; marks cards touching the header or footer as partial; inside a card, locates the dark icon square (stock strip) and the text area to its right. All positions are measured relative to detected elements, never as fixed screen fractions.
- **screens.products_info:** finds city cards inside the popup panel, reads each city name, and finds every highlighted goods cell generically (any number of rows, so expanded cards work). Cells without a price ("Specialties", "Shareable goods") are discarded.
- **preprocess:** a shared step that rescales each crop to a target text height (derived from the detected card or row height) and pads it, so that OCR input is scale-invariant. Engine-specific preprocessing lives inside each adapter.
- **ocr.protocol:** the engine Protocol and the TextLine value type.
- **ocr.rapidocr:** RapidOCR adapter. Mobile detection model, English recognition model, angle classifier off. Single-line reads use recognition only. The allowlist is applied by filtering the output. Works on colour input.
- **ocr.tesseract:** tesserocr adapter holding one persistent API instance, configured with the `tessdata_best` or `tessdata_fast` folder depending on the engine flag; language `eng`, LSTM engine. Block reads use page-segmentation mode 6 and line reads mode 7. The allowlist maps to Tesseract's character whitelist. Applies grayscale + Otsu binarisation internally.
- **parsing:** text lines in, typed fields out. Fuzzy label anchoring for Price/Profit/Weight; a tolerant number regex accepting variants like `(102%`, `102 %`; O→0 and l→1 fixes only inside numeric tokens; line-order fallback; Profit lines discarded; K/M quantity parsing.
- **validation:** hardcoded `CITIES` and `ITEMS` constants, fuzzy matching, plausibility checks, and the item-table checks (weight equality; price within ±2% of base_price × pct / 100), which run only once the table has data. Adds warnings; never modifies values.
- **models:** pydantic result schema.
- **debug:** renders annotated images into the debug directory.
- **Scripts (outside the package):** model download (tessdata best and fast at pinned versions, plus RapidOCR models into a git-ignored models folder) and scoring (JSON Lines vs ground truth).

### OCR engine Protocol
- `read_block(image) -> list[TextLine]` for multi-line regions such as a card's text area.
- `read_line(image, allowlist: str | None) -> TextLine | None` for single-line crops: city name, button labels, stock strip.
- Input is a BGR numpy array. A TextLine carries text, a bounding box relative to the input crop, and a confidence normalised to 0–1.
- Engines are built once per run. They also expose a name, which goes into every output record.

### Reference data (hardcoded constants)
- `CITIES`: the 40 cities from the README table, including Athens and Santo Domingo, spelled "Nassau" and "St. George’s".
- `ITEMS`: Agate, Alcohol, Bananas, Carpets, Cloth, Diamonds, Dye, Firearms, Fish, Gold, Leather, Meat, Medicine, Paper, Peanuts, Pearls, Porcelain, Tea Leaves, Tin, Tobacco. Each has `weight` and `base_price`, both unset until the user provides the table.
- The README's city → cheap-good mapping is not used.

### Fuzzy matching
- rapidfuzz, comparing names after normalisation (case-folding, typographic vs straight apostrophes, whitespace).
- Every name is output as `<field>_raw` (always) and `<field>_matched` (the canonical name if the best score is at least 80, else null). The score is included so the threshold can be tuned.

### Stock / sold out (Purchase tab only)
- Crop the bottom strip of the icon square. Enough red-hue pixels mean `sold_out = true` and `stock = 0`.
- Otherwise call `read_line` with the allowlist `0123456789.KM` and parse the K/M suffix into an integer.
- If unreadable, `stock = null` with a warning. On the Sell tab neither field is populated.

### Result schema (pydantic, one record per input image)
- Record: file, engine, screen (`purchase | sell | products_info | unknown`), `city_raw`, `city_matched`, city score; a list of market cards (market screens) or a list of popup city rows (popup); warnings; errors; timings (load, classify, segment, ocr, total, in ms).
- Market card: partial flag, `item_raw`, `item_matched`, item score, price, price_pct, weight, stock and sold_out (Purchase only), per-field confidence, warnings.
- Popup city row: `city_raw`, `city_matched`, score, partial flag, and a list of priced goods (`item_raw`, `item_matched`, score, price, price_pct, per-field confidence, warnings).
- Any field that couldn't be read is null. A card or goods entry is dropped only if both name and price are unreadable.

### Repository
- Copies of the example images live in a tracked test-images folder (`tests/imgs`), with hand-labelled ground truth beside it (`tests/ground_truth`, one JSON file per image, same schema subset as the output). The original `examples/` stays git-ignored.
- Append to `.gitignore`: models folder, debug output, result `*.jsonl` files. No commits unless the user asks.

## Testing Decisions

- **What makes a good test:** it checks externally visible behaviour at a seam (what comes out for a given input), never internal helpers, intermediate contours or private state. Tests should keep passing through refactors of the CV and OCR internals.
- **Seam A, the Pipeline API (primary):**
  - Smoke tests build a Pipeline once per available engine (`rapidocr`, `tessdata_best`, `tessdata_fast`) and run it over every image in the tracked test-images folder.
  - They assert the screen type and the matched city against ground truth. Field accuracy is **not** asserted; the scoring script measures it.
  - A test is skipped with a clear reason when its engine or model files aren't installed.
  - The scoring script uses the same Pipeline outputs (via the CLI's JSON Lines), so tests and scoring look at the same behaviour.
- **CLI (thin check on Seam A):** one subprocess test checks that one JSON line is written per input file, that the program refuses to run without `--engine`, that a corrupt or missing file produces an error record, and that the exit code is non-zero.
- **Seam B, text-to-fields (pure, fast, no engine):** given OCR text lines (with boxes and confidences), check the parsed fields. Cases cover:
  - complete Purchase and Sell cards;
  - Profit lines being ignored;
  - misread labels ("Prlce", "Welght");
  - O/0 and l/1 lookalikes in numbers;
  - malformed percentages;
  - line-order fallback;
  - partial cards (missing name, missing price);
  - K/M stock parsing;
  - popup priced vs specialty cells;
  - fuzzy matching at and around the 80 threshold, including the curly apostrophe in St. George’s;
  - plausibility warnings;
  - item-table checks, using a test-provided table.
- **Not tested directly:** OCR adapters, CV segmentation and preprocessing. They are covered through Seam A and inspected via `--debug-dir`.
- **Prior art:** none yet; the repo has no code or tests. Use pytest with parametrised tests over images and engines.
- **Ground truth:** labelled by the implementing agent from the example images, then reviewed by the user before it's used to judge engines.

## Out of Scope

- Merging results across screenshots (same city, overlapping scroll positions) and any storage or persistence.
- The server API itself (FastAPI, job queue, worker processes); the design only keeps the Pipeline and schema reusable for it.
- Multi-threading or multiprocessing.
- Template-based digit recognition.
- Icon matching and inferring item names from icons or weights.
- Thumbs-up / recommended badges, header stats (coins, cargo, timer), Sell-tab profit %, owned quantities on the Sell tab, and the Products Info expiry timer.
- "Specialties" and "Shareable goods" entries in the popup; the popup's "Sold Out Products" / "Unlisted Products" views.
- Directory or glob inputs and stdin path lists.
- Auto-correcting values from validation.
- Vision-LLM extraction.
- Video frame extraction (inputs are already-extracted images).

## Further Notes

- **Example set:** 10 images covering Boston (Purchase, scrolled twice), Cape Town (Sell, twice), Hangzhou (Sell, scrolled), Manila (Purchase, odd card count), the Products Info popup (two scroll positions), and others in the examples folder. Widths are 1080, 888 and 592 px; some have rounded corners and a home bar.
- **Known untested path:** no example shows an expanded Products Info city card. Generic cell detection is built without a sample. Add one to the test images when available.
- **Pending input:** the user will provide the item table (weight, base price) later; until then only plausibility checks run.
- **RapidOCR 3.x model handling:** check whether rapidocr 3.10 downloads models at first use, and make sure the download script and the Docker build pre-fetch them.
- **tesserocr packaging:** check whether the Linux and Windows wheels bundle libtesseract and tessdata or need system packages; the Dockerfile and the setup docs must reflect the answer.
- **Timing figures** from Windows aren't representative; official engine comparisons run in the Docker image.
