# 03 — Update the API contract

**What to build:** The API contract describes the system as agreed, and the generated Go server bindings are regenerated from it.
- `Reading`: `city`, `item`, `price`, `price_pct` and `stock` become **ExtractedValue** objects (`value`, `raw`, `confidence`, `engine`).
  - An object is null when the field isn't on the screen.
  - For added readings, raw, confidence and engine are null.
  - An edited field changes only `value`.
  - The old reading-level `raw` and `confidence` objects are removed.
- `Observation.engine` is removed. Engine names aren't a closed list.
- `Price` gains `price_source`, `current_stock_source` and `max_stock_source` (observation id plus reading id, nullable). The price CSV example gains the matching observation-id columns.
- `PATCH` bodies stay flat (plain values).
- The reading reason `previous_cycle` is removed.
- The price-cycle description is updated:
  - the precedence becomes admin edit, then uploader edit, then confidence-weighted OCR, with the newest edit winning within each level;
  - the clause saying an admin edit wins for stock is removed: `current_stock` is the newest captured reading, edited or not.
- `POST /uploads` documents the 429 `queue-full` problem with `Retry-After`.
- `media_url` is described as "null when the media file is not available".
- `GET /observations` gains a repeatable `id` filter.

See the spec (Implementation Decisions → API contract changes, Price calculation).

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] Every change listed above is in the contract, and the contract validates as OpenAPI 3.0.3.
- [ ] Examples (JSON and CSV) match the new shapes.
- [ ] The Go server bindings are regenerated, and the server module builds.
- [ ] The CI check comparing city and good lists with the rules file still passes (if ticket 01 has landed).
