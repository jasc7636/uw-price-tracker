# 12 — Database dashboard

**What to build:** A dashboard that shows the health of Postgres and which queries take the most time. The collector reads the figures with a role that can't see the app's data. See the spec, `.scratch/observability/spec.md`, sections "Database roles", "Metrics" and "Dashboards".

**Blocked by:** 07 — Host and containers dashboard. Not at the same time as 05, because both extend how the server creates roles.

**Status:** ready-for-agent

- [ ] The server creates `uw_monitor` at startup, and `server migrate` does too, if `MONITOR_DB_PASSWORD` is set. Without it, everything works as before. If the password is removed later, the next start takes away the role's login.
- [ ] The role reads Postgres's statistics and none of the app's tables. A test at the server's main seam checks both.
- [ ] Query statistics are switched on in the Compose stack, and utility statements aren't tracked. The server creates the extension together with the role.
- [ ] These metrics arrive: reachability, connections, transactions, cache hits, locks, deadlocks, longest open transaction, vacuum, and table and database sizes.
- [ ] The 50 most time-consuming queries arrive with calls and time. Their text has placeholders instead of values. No text of currently running queries is sent.
- [ ] The dashboard has the `environment` switch and shows all of these, including the slowest queries on average.
- [ ] The example environment file lists the new setting. A random local password is added to the developer's own environment file without being printed.
- [ ] CI's checks of metric names and the number of series cover the new dashboard.
- [ ] The README says that switching this on restarts Postgres once.
- [ ] By hand, once 01 is done: the dashboard shows local data.
