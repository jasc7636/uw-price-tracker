# 04 — Server skeleton, deployment, alliances and access

**What to build:** A running Go server behind HTTPS on which an alliance founder can create an alliance and members and admins can use their links. The deployment and test harness built here carry every later ticket.
- The server implements the generated strict server interface. Operations not built yet answer "not implemented" as a problem+json response.
- Database migrations run when the server starts. Tables in this ticket: alliances and their tokens.
- `POST /alliances`: creates an alliance and returns the member and admin links.
  - Admin tokens are stored as SHA-256 hashes.
  - Member tokens are stored encrypted with a key from the environment.
- `GET /alliances` returns name, creation time, role and member link. Stats are zero until later tickets fill them.
- Authentication middleware:
  - takes the token from the bearer header or `?token=`, and answers 400 when both are present and differ;
  - answers the same 401 for missing, unknown or rotated tokens, and 403 for a valid token without the needed role.
- The `token` query parameter never appears in server logs.
- Errors are RFC 9457 problem+json.
- One Docker Compose file with `caddy`, `server` and `postgres`:
  - Caddy gets certificates for `DOMAIN` and leaves `token` out of its access log.
  - Only ports 80 and 443 are published.
  - Settings and secrets come from an environment file that stays out of git.
- The server's test harness runs in-process HTTP tests against a real, throwaway Postgres database.

See the spec (stories 1–5, 9–11, 69–71, 77; Implementation Decisions → Modules (server), Architecture and deployment, Configuration; Testing Decisions → Seam 1).

**Blocked by:** 03 — Update the API contract

**Status:** ready-for-agent

- [ ] The server starts, runs its migrations and serves `/api/v1` through the generated router.
- [ ] Creating an alliance returns working member and admin links. The admin token is stored only as a hash, the member token encrypted.
- [ ] `GET /alliances` works with the member and the admin token and reports the right role.
- [ ] Bearer and query token both work. Differing values give 400. Missing or unknown tokens give an identical 401.
- [ ] Tokens never appear in server or proxy access logs.
- [ ] The Compose stack starts with one command. `curl` over HTTPS can create an alliance. The server and Postgres aren't reachable from outside.
- [ ] No credential is hard-coded. The environment file is git-ignored, and an example file documents every variable.
- [ ] Seam 1 tests run against a real Postgres and cover creation, roles, 400/401/403.
