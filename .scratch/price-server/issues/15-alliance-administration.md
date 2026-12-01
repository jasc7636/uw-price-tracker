# 15 — Alliance administration

**What to build:** Admins can replace leaked links and delete their alliance, and alliance creation can't be abused.
- `POST /alliances/links:rotate` issues a new member link and a new admin link:
  - both old links stop working immediately, including the admin link that made the call;
  - edit tokens, observations and prices are unaffected.
- `DELETE /alliances` removes the alliance with all its observations, readings, jobs, edit tokens and media. Rows are deleted first, then the alliance's media folder.
- `POST /alliances` is rate-limited per IP and answers 429 with `Retry-After` when exceeded.

See the spec (stories 6–8, 12; Implementation Decisions → Access, Architecture and deployment (media folder)).

**Blocked by:** 09 — Correcting and deleting observations

**Status:** done

- [x] After rotation, the old member and admin tokens get 401, the new ones work, and existing edit tokens still work.
- [x] Deleting an alliance removes all its data and its media folder. Other alliances are untouched.
- [x] Repeated alliance creation from one IP gets 429 with `Retry-After`.
- [x] Seam 1 tests cover rotation, deletion and the rate limit.

## Comments

- The limit is `ALLIANCE_CREATE_MAX_PER_HOUR` (default 10), a sliding hour per client, kept in memory. Only created alliances count: refused requests (400, 422) don't, and a creation the database fails is taken back. `Retry-After` is the time until the client's oldest creation in the hour is an hour old.
- A client is its IP address, an IPv6 address by its /64 network. Behind Caddy, the server sees Caddy's address on the Compose network: a request from a private or loopback address takes its client from the last `X-Forwarded-For` entry (the one Caddy sets); a request from a public address ignores the header, so a client that reaches the server directly can't pick its address.
- The 429 problem type is `/problems/too-many-requests`.
- `DELETE /alliances` deletes the alliance's row; the foreign keys cascade to observations, readings, jobs, edit tokens and the queue turn. Then it removes `<MEDIA_DIR>/<alliance id>`. If that fails, the files are left to the cleanup (no observation exists for them).
- With this, every operation of the contract is built; the 501 fallback is gone.
- Left open: an upload committing while its alliance is deleted can recreate the empty alliance folder (`MkdirAll` before the rename); its file is removed when the commit fails, but the cleanup removes files, not folders, so the empty folder stays. And a rotation racing a deletion of the same alliance gets `500` instead of `401`.
- With Docker's default (no IPv6), IPv6 clients reach Caddy through Docker's proxy with its address, so they share one count. Noted in the server README.
