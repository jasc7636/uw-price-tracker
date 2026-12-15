# 14 — Operator command for a new admin link

**What to build:** The server operator can recover an alliance whose admin link was lost, for example after a rotate response never arrived, without editing the database. A server subcommand issues a new admin link for an alliance and prints it. Members aren't affected. See the spec, `.scratch/frontend/spec.md`, section "Server changes (approved) → Operator command".

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] **A new subcommand** of the server binary takes an alliance ID, issues a new admin token, stores only its hash, and prints the full admin link for the configured domain.
- [ ] The old admin token stops working. The member token and all edit tokens keep working.
- [ ] An unknown alliance ID fails with a clear message and a non-zero exit code.
- [ ] The command reads the same configuration as the server (database URL, domain) and needs no running server.
- [ ] No API change and no database schema change.
- [ ] **A Seam 1 test** runs the command in-process against the test database. Then over HTTP:
  - the new admin link works with admin rights
  - the old admin link gets a 401
  - the member link still works
- [ ] The server README documents the command, including how to run it inside the Compose stack.
