# 06 — Scoring script (output vs ground truth)

**What to build:** a developer can run the CLI once per engine with `-o`, then score each JSON Lines file against the tracked ground truth to compare engines objectively. The script reports:
- per-field accuracy for screen, city, item name, price, price percentage and weight;
- cards found, missed and spurious;
- mean, median and max total time per image;
- a per-image breakdown of mismatches.

Cards are paired between output and ground truth by matched item name, falling back to position for cards without a name. Comparison is driven by the fields present in ground truth, so card fields added later (e.g. stock) are scored as soon as they are labelled, without changing the script. See the spec ("Engine comparison" stories 55–56; Testing Decisions → Seam A).

**Blocked by:** 04 — City name on market screens; 05 — Market item cards

**Status:** ready-for-agent

- [ ] Script takes a JSON Lines file (and optionally the ground-truth folder) and prints a readable summary; optionally writes a machine-readable summary
- [ ] Per-field accuracy for screen, city_matched, item_matched, price, price_pct and weight
- [ ] Card pairing by matched item name, with a position fallback; counts found/missed/spurious cards
- [ ] Timing statistics from the records' total timing
- [ ] Per-image list of mismatches showing expected vs actual
- [ ] Any card field present in ground truth is scored without script changes (generic field comparison)
- [ ] Images missing from either side are reported, not crashed on
- [ ] README section explains how to run each engine and score the outputs
