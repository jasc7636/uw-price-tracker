package app_test

import (
	"context"
	"slices"
	"testing"
	"time"
)

// Password of the monitoring role in tests.
const testMonitorPassword = "test-monitor-password"

// newMonitorHarness is newHarness with the monitoring role.
func newMonitorHarness(t *testing.T) *harness {
	t.Helper()
	withoutRole(t, "uw_monitor")
	return newHarness(t, "MONITOR_DB_PASSWORD", testMonitorPassword)
}

// monitorURL is the test database's URL with the monitoring role's credentials.
func (h *harness) monitorURL() string { return h.roleURL("uw_monitor", testMonitorPassword) }

func TestTheMonitorRoleReadsTheStatistics(t *testing.T) {
	h := newMonitorHarness(t)
	h.createAlliance("Northern Traders")
	ctx := context.Background()

	// Another role's open transaction: when it began is shown only to roles that
	// may read all statistics.
	other := connect(t, h.dbURL)
	tx, err := other.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	conn := connect(t, h.monitorURL())
	for what, sql := range map[string]string{
		"open transactions": "SELECT count(*) > 0 FROM pg_stat_activity WHERE xact_start IS NOT NULL AND usename <> 'uw_monitor' AND datname = current_database()",
		"transactions":      "SELECT xact_commit > 0 FROM pg_stat_database WHERE datname = current_database()",
		"locks":             "SELECT count(*) > 0 FROM pg_locks",
		"connection limit":  "SELECT setting::int > 0 FROM pg_settings WHERE name = 'max_connections'",
		"database sizes":    "SELECT min(pg_database_size(oid)) > 0 FROM pg_database",
		"table sizes":       "SELECT pg_table_size(relid) > 0 FROM pg_stat_user_tables WHERE relname = 'alliances'",
	} {
		var ok bool
		if err := conn.QueryRow(ctx, sql).Scan(&ok); err != nil || !ok {
			t.Errorf("%s as uw_monitor: %v, %v", what, ok, err)
		}
	}
}

func TestTheMonitorRoleReadsNoneOfTheAppsData(t *testing.T) {
	h := newMonitorHarness(t)
	h.createAlliance("Northern Traders")
	ctx := context.Background()
	if _, err := connect(t, h.dbURL).Exec(ctx, "ANALYZE"); err != nil {
		t.Fatal(err)
	}
	conn := connect(t, h.monitorURL())

	tables := queryStrings(t, conn, `
		SELECT relname::text FROM pg_class
		WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm', 'f')`)
	if !slices.Contains(tables, "alliances") {
		t.Fatalf("tables %v, want the app's", tables)
	}
	for _, table := range tables {
		if _, err := conn.Exec(ctx, "SELECT FROM public."+table); sqlState(err) != "42501" {
			t.Errorf("reading %s as uw_monitor: %v, want permission denied", table, err)
		}
	}
	if columns := queryStrings(t, conn, `
		SELECT c.relname || '.' || a.attname
		FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
		WHERE c.relnamespace = 'public'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped
		  AND has_column_privilege(c.oid, a.attnum, 'SELECT, INSERT, UPDATE, REFERENCES')`); len(columns) > 0 {
		t.Errorf("uw_monitor may read or change %v, want none", columns)
	}
	// The planner's statistics quote the most common values of a column.
	if columns := queryStrings(t, conn, "SELECT tablename || '.' || attname FROM pg_stats WHERE schemaname = 'public'"); len(columns) > 0 {
		t.Errorf("uw_monitor sees values of %v in pg_stats, want none", columns)
	}
	if functions := queryStrings(t, conn, `
		SELECT proname::text FROM pg_proc
		WHERE pronamespace = 'public'::regnamespace AND has_function_privilege(oid, 'EXECUTE')`); len(functions) > 0 {
		t.Errorf("uw_monitor may execute %v, want none", functions)
	}
	for _, sql := range []string{"CREATE TABLE public.t (i int)", "SET ROLE uw_worker", "SET ROLE pg_read_all_data"} {
		if _, err := conn.Exec(ctx, sql); sqlState(err) != "42501" {
			t.Errorf("%s as uw_monitor: %v, want permission denied", sql, err)
		}
	}
}

// Without the setting in compose.yaml that loads the extension into Postgres,
// its view exists but says that it has to be loaded.
func TestTheMonitorRoleReadsTheQueryStatistics(t *testing.T) {
	h := newMonitorHarness(t)
	_, err := connect(t, h.monitorURL()).Exec(context.Background(), "SELECT query, calls, total_exec_time FROM pg_stat_statements")
	if err != nil && sqlState(err) != "55000" {
		t.Errorf("reading pg_stat_statements as uw_monitor: %v", err)
	}
}

// The statistics of queries are for uw_monitor only: the other roles' rights
// are the same as without it.
func TestTheQueryStatisticsAreHiddenFromTheOtherRoles(t *testing.T) {
	withoutRole(t, "uw_debug")
	withoutRole(t, "uw_monitor")
	h := newHarness(t, "DEBUG_DB_PASSWORD", testDebugPassword, "MONITOR_DB_PASSWORD", testMonitorPassword)
	for role, url := range map[string]string{"uw_debug": h.debugURL(), "uw_worker": h.workerURL()} {
		if _, err := connect(t, url).Exec(context.Background(), "SELECT FROM pg_stat_statements"); sqlState(err) != "42P01" {
			t.Errorf("reading pg_stat_statements as %s: %v, want no such table", role, err)
		}
	}
}

// The size of a table can't be read while another transaction has locked it
// completely. The collector reads everything over one connection, so waiting
// for long would cost it all other figures, too.
func TestTheMonitorRoleDoesNotWaitLongForALock(t *testing.T) {
	h := newMonitorHarness(t)
	ctx := context.Background()
	tx, err := connect(t, h.dbURL).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, "LOCK TABLE alliances"); err != nil {
		t.Fatal(err)
	}

	waiting, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	_, err = connect(t, h.monitorURL()).Exec(waiting, "SELECT pg_table_size('public.alliances')")
	if sqlState(err) != "55P03" {
		t.Errorf("reading the size of a locked table: %v, want refused after a short wait", err)
	}
}
