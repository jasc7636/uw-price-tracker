# 08 — Reviewing observations

**What to build:** Members can browse their alliance's observations, watch uploads in progress, see how each reading relates to the current price, and open the original file.
- `GET /observations`, newest upload first, with:
  - filters `status`, `city`, `item`, `cycle`, `edited_by`, `needs_review`, and the repeatable `id`;
  - cursor pagination (`cursor`, `limit`, `next_cursor`);
  - CSV output.
- Reading statuses are calculated at read time:
  - `current` if the reading agrees with the current price, `conflict` if not;
  - `expired` if it's from an earlier cycle;
  - `rejected` as stored.
- Per-observation counts (readings, current, conflict, rejected, expired, warnings), `current_cycle`, `edited_by`, and `media_url` (null when the media file isn't available).
- `needs_review` means at least one reading is rejected, in conflict, or unedited with warnings.
- `GET /observations/{oid}/media` serves the original file with its content type:
  - supports `Range` (206, 416) and conditional requests;
  - works with `?token=` in `<img>` and `<video>` tags;
  - uses its own response type that satisfies the generated interface, because the generated media responses can't do `Range`.

See the spec (stories 26–28, 37–43; Implementation Decisions → HTTP API, Price calculation (reading status), Web app status updates).

**Blocked by:** 05 — Tracer bullet: screenshot upload to price

**Status:** ready-for-agent

- [ ] Every filter narrows the list as specified. `id` can be repeated and returns exactly those observations.
- [ ] Pagination returns every observation exactly once across pages.
- [ ] CSV output matches the contract's columns.
- [ ] Reading statuses and counts reflect the current price and cycle at the time of the request. A reading turns `expired` after a reset without any write.
- [ ] `needs_review` matches the rule above.
- [ ] Media is served with the right content type. Range requests return 206 with the right bytes, and invalid ranges return 416.
- [ ] `?token=` works on the media endpoint.
- [ ] Seam 1 tests cover filters, pagination, CSV, statuses across a reset (controllable clock) and Range requests.
