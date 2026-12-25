# 05 — Debug role and MCP connections

**What to build:** A developer can query the local database read-only through an MCP server, without any way to change data or see tokens. The connection to production is prepared and works once there is a production host and an SSH tunnel is open. See the spec, `.scratch/observability/spec.md`, sections "Database roles" and "MCP access".

**Blocked by:** None — can start immediately. Not at the same time as 12, because both extend how the server creates roles.

**Status:** done

- [x] The server creates `uw_debug` at startup, and `server migrate` does too, if `DEBUG_DB_PASSWORD` is set. Without it, everything works as before. If the password is removed later, the next start takes away the role's login.
- [x] The role may only `SELECT`: every table, except the token hashes and the encrypted member token.
- [x] Its transactions are read-only by default, and its statements stop after 30 seconds.
- [x] Tests at the server's main seam:
  - it reads what it should
  - it can't write, call the queue functions or read the token columns
  - its time limit is set
  - the test fails while a table is neither granted nor listed as hidden
  - without the password the role doesn't exist
- [x] The repository's shared MCP configuration has `uw-db-local` and `uw-db-prod`. It holds no secrets. Passwords come from the developer's environment file, with separate settings for local and production.
- [x] The MCP server is a maintained one, pinned to a version. The choice and the reason are in this ticket's comments.
- [x] An optional Compose override opens Postgres on the local machine's loopback address only. The normal Compose file still publishes no database port.
- [x] A helper opens the SSH tunnel to Postgres on the production host. No port is published there.
- [x] The local ports differ from each other and from the test database's port.
- [x] The example environment file lists the new settings with empty values. Random local passwords are added to the developer's own environment file without being printed, and git ignores that file.
- [x] By hand: a query through `uw-db-local` works, and a write is refused.
- [x] The README describes both connections, the tunnel, and what the role can and can't see.

## Comments

**MCP server:** [DBHub](https://github.com/bytebase/dbhub) (`@bytebase/dbhub`), pinned to 2.4.1.

- It is maintained: several releases in December 2026. The old reference server, `@modelcontextprotocol/server-postgres`, is archived.
- Its read-only mode checks each statement with Postgres's own parser and then runs it in a `READ ONLY` transaction.
- It reads the password from `.env` itself, so `.mcp.json` needs no secrets and no start script. It has two tools, for running SQL and for exploring the schema.
- 2.4.1 closes ways around the read-only mode. The newer versions up to 2.7.0 mostly add MongoDB and Redis, which this project doesn't use.
- Not chosen: Google's MCP Toolbox, which is maintained too but brings far more tools. Postgres MCP Pro needs Python tooling (`uvx`) or Docker, and had no release between May 2025 and December 2026.

**Local port:** Docker publishes no port of a container that is only on an internal network. Putting Postgres on a second network opened the port, but also gave Postgres a way to the internet on Docker Desktop, even with masquerading off. The override therefore starts a small container (`alpine/socat`) that passes connections on. Postgres stays isolated and isn't created again.

**Tunnel:** the helper asks Docker on the production host for the address of the Postgres container, so its SSH user must be allowed to run `docker`.

**Checked by hand,** on a separate stack made from these Compose files, not on the running one:

- Through `uw-db-local`, queries work. Writes, the token columns and `claim_job` are refused. With `psql` as `uw_debug`, a write is refused too, also with read-only transactions switched off.
- With `compose.yaml` alone the port is closed. With the override it is open on loopback, not on the LAN address.
- `uw-db-prod` worked through `debug_tunnel.py` and a throwaway SSH server in place of the production host. It wasn't tried with a real one, because there is none yet.
- Claude Code on Windows ran a query through `uw-db-local` and got a `DELETE` refused. The other checks used a small test client that starts the same commands.
- `uw-db-prod` shows as failed while `PROD_DEBUG_DB_PASSWORD` is empty, because DBHub doesn't start without a password.

**Limits:**

- The MCP client has to be started in the repository's root folder, because DBHub looks for `.env` in the working directory. DBHub's process then has every value in `.env` in its environment, not only the debug password.
- `npx` pins DBHub itself, but not the packages it depends on.
- With read-only transactions switched off, the role can still create temporary tables and large objects, because Postgres allows that to every role. It can't touch the app's data.
- Emptying the password doesn't close connections that are already open.
- Tests that use `uw_debug` remove the role from the test Postgres again. Don't run the server's and the worker's tests against the same test Postgres at the same time.

**For ticket 12:** `db.RolePasswords`, `setUpRole` and `removeLogin` in `server/internal/db/roles.go` are ready for `uw_monitor`.
