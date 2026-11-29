# 06 — Scoring script (output vs ground truth)

**What to build:** a developer can run the CLI once per engine with `-o`, then score each JSON Lines file against the tracked ground truth to compare engines objectively. The script reports:
- per-field accuracy for screen, city, item name, price, price percentage and weight;
- cards found, missed and spurious;
- mean, median and max total time per image;
- a per-image breakdown of mismatches.

Cards are paired between output and ground truth by matched item name, falling back to position for cards without a name. Comparison is driven by the fields present in ground truth, so card fields added later (e.g. stock) are scored as soon as they are labelled, without changing the script. See the spec ("Engine comparison" stories 55–56; Testing Decisions → Seam A).

**Blocked by:** 04 — City name on market screens; 05 — Market item cards

**Status:** resolved

- [x] Script takes a JSON Lines file (and optionally the ground-truth folder) and prints a readable summary; optionally writes a machine-readable summary
- [x] Per-field accuracy for screen, city_matched, item_matched, price, price_pct and weight
- [x] Card pairing by matched item name, with a position fallback; counts found/missed/spurious cards
- [x] Timing statistics from the records' total timing
- [x] Per-image list of mismatches showing expected vs actual
- [x] Any card field present in ground truth is scored without script changes (generic field comparison)
- [x] Images missing from either side are reported, not crashed on
- [x] README section explains how to run each engine and score the outputs

**2026-11-29 — implemented** on `docs/screenshot-ocr-prototype-spec`, as `scripts/score.py` (standard library only).

- Usage: `python scripts/score.py RESULTS [--ground-truth FOLDER] [--json SUMMARY]`. The ground truth defaults to `tests/ground_truth`. Records are matched to it by image file name, whatever folder the CLI was given.
- Image fields are every ground-truth key except `file` and `cards`. Card fields are every key of each ground-truth card, including `partial`. Values are compared for exact equality, so a ground-truth `null` (unreadable in the image) requires `null` in the output.
- Pairing:
  - By `item_matched` first, each card with the first unpaired card of the same name.
  - The name pairs that are in reading order on both sides split the lists into gaps, and the leftovers of each gap pair by position within it. Above the first named card, positions count upwards from it, so a missed cut-off top card doesn't shift the cards below.
  - A positional pair needs at least one unnamed card.
- A missed card counts as wrong in every field. Timing (mean, median, max of `timings.total`) covers every image in the file, labelled or not.
- Mismatches are listed per image. A wrong `*_matched` also shows the `*_raw` text.
- Reported rather than fatal: images missing from the output, records without ground truth, unreadable lines, duplicate records (the first is scored) and duplicate or unreadable ground-truth files. A missing results file or ground-truth folder exits with code 2.
- Tests (`tests/test_score.py`, 11) run `main` on files written to a temp folder and check the JSON summary and the printed text. One of them scores the tracked ground truth against itself and must come out perfect.
- Results on the 10 test images (Windows timings, not representative):

  | Engine | item_matched | price | other fields | cards found | mean ms/image |
  | --- | --- | --- | --- | --- | --- |
  | rapidocr | 96/96 | 96/96 | 100 % | 96/96 | 2268 |
  | tessdata_best | 95/96 | 96/96 | 100 % | 96/96 | 815 |
  | tessdata_fast | 95/96 | 95/96 | 100 % | 96/96 | 406 |

  Every miss is the Cloth card cut off by the footer in `Screenshot_20250403-214939`. With tessdata_best its name reads "Cloth oY" yet `item_matched` is null, because the stray word pulls the ratio below 80. Matching on the best word or a partial ratio might recover it (not changed here).
- Code review (Standards + Spec) applied:
  - The position fallback first used absolute list positions, so one missed card shifted every later pair. It now pairs within the gaps between name-matched cards.
  - Helpers made private, as in `download_models.py`. `Tally.accuracy`, `CardCounts.add` and one `_score_fields` for image and card fields.
  - Duplicate ground-truth files reported, and badly typed `timings`/`cards` tolerated.
  - The README example no longer writes the JSON summary into the repository root.

  Not changed:
  - An output that leaves out a key counts as `null` (the CLI always writes every key).
  - Cards on a wrongly classified screen are not counted as spurious when the ground truth has no `cards` (popups).
  - Mismatches stay plain dicts, since they go into the JSON summary as they are.
