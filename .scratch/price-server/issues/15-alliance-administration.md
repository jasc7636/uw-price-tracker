# 15 — Alliance administration

**What to build:** Admins can replace leaked links and delete their alliance, and alliance creation can't be abused.
- `POST /alliances/links:rotate` issues a new member link and a new admin link:
  - both old links stop working immediately, including the admin link that made the call;
  - edit tokens, observations and prices are unaffected.
- `DELETE /alliances` removes the alliance with all its observations, readings, jobs, edit tokens and media. Rows are deleted first, then the alliance's media folder.
- `POST /alliances` is rate-limited per IP and answers 429 with `Retry-After` when exceeded.

See the spec (stories 6–8, 12; Implementation Decisions → Access, Architecture and deployment (media folder)).

**Blocked by:** 09 — Correcting and deleting observations

**Status:** ready-for-agent

- [ ] After rotation, the old member and admin tokens get 401, the new ones work, and existing edit tokens still work.
- [ ] Deleting an alliance removes all its data and its media folder. Other alliances are untouched.
- [ ] Repeated alliance creation from one IP gets 429 with `Retry-After`.
- [ ] Seam 1 tests cover rotation, deletion and the rate limit.
