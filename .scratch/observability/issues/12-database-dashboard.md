# 12 — Database dashboard

**What to build:** A dashboard that shows the health of Postgres and which queries take the most time. The collector reads the figures with a role that can't see the app's data. See the spec, `.scratch/observability/spec.md`, sections "Database roles", "Metrics" and "Dashboards".

**Blocked by:** 07 — Host and containers dashboard. Not at the same time as 05, because both extend how the server creates roles.

**Status:** ready-for-human

- [x] The server creates `uw_monitor` at startup, and `server migrate` does too, if `MONITOR_DB_PASSWORD` is set. Without it, everything works as before. If the password is removed later, the next start takes away the role's login.
- [x] The role reads Postgres's statistics and none of the app's tables. A test at the server's main seam checks both.
- [x] Query statistics are switched on in the Compose stack, and utility statements aren't tracked. The server creates the extension together with the role.
- [x] These metrics arrive: reachability, connections, transactions, cache hits, locks, deadlocks, longest open transaction, vacuum, and table and database sizes.
- [x] The 50 most time-consuming queries arrive with calls and time. Their text has placeholders instead of values. No text of currently running queries is sent.
- [x] The dashboard has the `environment` switch and shows all of these, including the slowest queries on average.
- [x] The example environment file lists the new setting. A random local password is added to the developer's own environment file without being printed.
- [x] CI's checks of metric names and the number of series cover the new dashboard.
- [x] The README says that switching this on restarts Postgres once.
- [ ] By hand, once 01 is done: the dashboard shows local data.

## Comments

Everything is built and tested except the last box. The steps for it are in `deploy/grafana/README.md`: "Switching it on", then "Dashboards".

**How it works:** Alloy's built-in Postgres exporter reads the statistics once a minute as `uw_monitor`, over the network `db`. An allow-list in `config.alloy` decides what is sent. The Grafana README, "Metrics", and the server README, "Monitoring role", describe it. The dashboard is `deploy/grafana/dashboards/database.json`.

**Decided beyond the ticket:**

- The role gets only `pg_read_all_stats`, not the wider `pg_monitor`.
- The extension is in a schema of its own, `monitoring`, so that `uw_debug` and `uw_worker` don't see it.
- **The role waits at most 2 seconds for a lock.** Without that, one completely locked table cost all figures: the exporter reads everything over one connection and waited for that table's size.
- `pg_scrape_up` is sent too, because `pg_up` is missing when Postgres accepts connections but doesn't answer.
- With observability on but without `MONITOR_DB_PASSWORD`, the collector runs without the database's metrics and says so in its log.
- "Slowest queries on average" shows figures since the statistics began, not of the chosen time range. A query that ran only once would otherwise be missing.

**Limits:**

- While a table is completely locked, the size and vacuum figures of all tables are missing.
- The 50 queries are the ones with the most time in total, so a slow but rare one can be missing. The exporter also leaves out the fastest tenth.
- Query texts are cut off after 1,000 characters.
- Locks and waits are read once a minute. Shorter ones don't show.

**Tried out** on Docker Desktop, in a stack of its own, not the running one:

- The smoke test passes with `--video --logs --observability`, with 701 series, and without observability and the new password with `--video --logs`.
- The dashboard was looked at in a local Grafana 13.4.1, with a provoked deadlock, a lock wait and a long transaction.
- With Postgres paused, "Reachable" shows "no", and the host's metrics go on arriving.
- No value was left in the statistics after `COPY`, `EXPLAIN`, `PREPARE`, cursors, `CREATE TABLE AS` and `ALTER ROLE … PASSWORD`.

**Not tried:** the CI job itself, because nothing was pushed, and the real Grafana Cloud.

**Unstable tests, not from this ticket:** `TestAJobWhoseThirdAttemptFailsEndsFailed` and `TestAJobWhoseLeaseExpiredIsTakenOver` each failed once and passed when run again. They wait 0.1 s longer than a lease, and the clock of Docker's VM on this computer drifts by more than that within two seconds.

**For ticket 13:**

- Unreachable is `(max(pg_up) or max(pg_scrape_up)) == 0`, as in the panel "Reachable". While the collector is off, both are missing.
- Connections in use: `sum(pg_stat_activity_count) / max(pg_settings_max_connections)`.
- The longest open transaction is `pg_long_running_transactions_oldest_timestamp_seconds`, which despite its name is an age in seconds.
