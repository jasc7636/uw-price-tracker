# 02 — Worker turns one image into a result document

**What to build:** Given one screenshot, the worker produces the result document that it will later hand to the database: the observation's screens, cities, warnings and readings, in the agreed shape. This is the worker half of the tracer bullet. It runs without a database.
- The Pipeline also accepts an image that's already decoded, not only a file path.
- An observation processor turns an image file into one result document: `processing_ms`, screens, cities seen, observation warnings and readings.
- Each reading carries city, good, price, percentage and stock. Each of these is either null (not present on that screen) or an **extracted value**: value, raw OCR text, confidence and engine. Each reading also has screen, partial flag, location (box; frame time null for images), warnings, and rejected-or-not with a reason.
- Market cards and Products Info goods both become readings. A card without a readable city is rejected as `city_unmatched`.
- The reject/warn table from the spec applies:
  - rejected: `city_unmatched`, `item_unmatched`, `no_price`, `implausible` (percentage out of range, price inconsistent with base price, wrong weight);
  - an implausible stock becomes null with a warning, and the reading is kept.
- A JSON Schema defines the result document. It's the contract that the server's `complete_job` will validate against.

See the spec (stories 39–42; Implementation Decisions → Modules (worker), Validation, Result document; Testing Decisions → Seams 2 and 3).

**Blocked by:** 01 — Worker reads game data from the shared rules file

**Status:** ready-for-agent

- [ ] The Pipeline processes a decoded image exactly like the same image loaded from a path.
- [ ] The observation processor returns one result document per image file, covering market screens and the Products Info popup.
- [ ] Every extracted field is an extracted value (value, raw, confidence, engine) or null.
- [ ] Rejected readings carry the reason from the reject/warn table. An implausible stock is nulled with a warning.
- [ ] The result-document JSON Schema exists in a place both worker and server can use.
- [ ] Seam 2 tests: every tracked test image produces a result document that validates against the schema, with readings matching the ground truth for screen, city and goods.
- [ ] Engine availability works as today: tests skip with a reason when an engine or its models are missing.
