# 05 — Debug role and MCP connections

**What to build:** A developer can query the local database read-only through an MCP server, without any way to change data or see tokens. The connection to production is prepared and works once there is a production host and an SSH tunnel is open. See the spec, `.scratch/observability/spec.md`, sections "Database roles" and "MCP access".

**Blocked by:** None — can start immediately. Not at the same time as 12, because both extend how the server creates roles.

**Status:** ready-for-agent

- [ ] The server creates `uw_debug` at startup, and `server migrate` does too, if `DEBUG_DB_PASSWORD` is set. Without it, everything works as before. If the password is removed later, the next start takes away the role's login.
- [ ] The role may only `SELECT`: every table, except the token hashes and the encrypted member token.
- [ ] Its transactions are read-only by default, and its statements stop after 30 seconds.
- [ ] Tests at the server's main seam:
  - it reads what it should
  - it can't write, call the queue functions or read the token columns
  - its time limit is set
  - the test fails while a table is neither granted nor listed as hidden
  - without the password the role doesn't exist
- [ ] The repository's shared MCP configuration has `uw-db-local` and `uw-db-prod`. It holds no secrets. Passwords come from the developer's environment file, with separate settings for local and production.
- [ ] The MCP server is a maintained one, pinned to a version. The choice and the reason are in this ticket's comments.
- [ ] An optional Compose override opens Postgres on the local machine's loopback address only. The normal Compose file still publishes no database port.
- [ ] A helper opens the SSH tunnel to Postgres on the production host. No port is published there.
- [ ] The local ports differ from each other and from the test database's port.
- [ ] The example environment file lists the new settings with empty values. Random local passwords are added to the developer's own environment file without being printed, and git ignores that file.
- [ ] By hand: a query through `uw-db-local` works, and a write is refused.
- [ ] The README describes both connections, the tunnel, and what the role can and can't see.
