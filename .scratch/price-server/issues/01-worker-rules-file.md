# 01 — Worker reads game data from the shared rules file

**What to build:** The game data the worker validates against comes from one shared JSON rules file instead of constants in code. The Go server will later read the same file, and the API contract's city and good lists are checked against it in CI.
- The rules file holds:
  - the 40 cities;
  - the 20 goods with weight and base price: the 19 extracted values from the spec, Porcelain with null weight and base price;
  - the plausible percentage range (85–110);
  - the price check mode `rounded_pct`;
  - the stock plausibility limits;
  - the name match threshold (80).
- A JSON Schema describes the file. Loading fails loudly on a file that doesn't match it.
- The worker reads the file from `RULES_FILE` and ships a copy as its default, so the CLI and tests work without configuration.
- Price check: `rounded_pct` replaces the 2 % tolerance. A price is consistent when `round(price × 100 ÷ base price)` equals the percentage. A null weight or base price skips the checks that need it.
- The worker image builds with the repository root as build context, so it can copy the rules file. Its pinned engine versions and pre-downloaded models stay as they are.

See the spec (stories 74–76; Implementation Decisions → Validation (shared rules), Architecture and deployment → Builds).

**Blocked by:** None — can start immediately

**Status:** done

- [x] One rules file plus its JSON Schema. The item table matches the spec (Porcelain null).
- [x] The worker's cities, goods, weights, base prices, percentage range, stock limits and match threshold all come from the rules file. No game data stays in code constants.
- [x] `RULES_FILE` selects the file. Without it, the bundled copy is used.
- [x] A rules file that violates the schema stops the worker at startup with a clear message.
- [x] The `rounded_pct` check flags inconsistent prices. All cards in the tracked test images pass it.
- [x] A good with null weight or base price skips the weight and price checks without errors.
- [x] A CI check fails when the `City` or `Item` enum in the API contract differs from the rules file.
- [x] The worker image builds from the repository root and its smoke tests pass.
- [x] Text-to-fields tests cover `rounded_pct` (consistent, off by one digit, rounding at .5), null table entries and loading from a test-provided rules file.

## Comments

Done in `cb9522f` (feat: worker reads game data from the shared rules file) and `9e78917` (fix: stock limits are 1-99999, with 0 only when sold out), on top of `a4ec5c6` (the move into `worker/`).

- Stock limits: 1-99999. The game shows "Sold out" instead of 0, so 0 is plausible only on a sold-out card. 100K and more doesn't exist.
- `rounded_pct` rounds halves up (Carpets 394/400 = 98.5% shows as 99%); the Go side must do the same (`math.Round` does for positive values).
- The worker bundles a copy of `rules/rules.json` and the schema in `worker/src/uncharted_waters_ocr/data/`; a test fails while they differ from `rules/`.
- CI is a GitHub Actions workflow (`.github/workflows/ci.yml`), assumed since the repository has no remote yet.
