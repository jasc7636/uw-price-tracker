package app_test

import (
	"context"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"uncharted-waters/server/internal/app"
	"uncharted-waters/server/internal/db"
	"uncharted-waters/server/internal/dbtest"
)

// Password of the debug role in tests.
const testDebugPassword = "test-debug-password"

// hiddenFromDebug is every column of the schema that uw_debug can't read. A
// table that is hidden as a whole has all its columns here. When the test that
// uses it fails for a new table, decide: grant the table in
// internal/db/debug.go, or list its columns here.
var hiddenFromDebug = []string{
	"alliances.admin_token_hash",
	"alliances.member_token_enc",
	"alliances.member_token_hash",
	"edit_tokens.token_hash",
}

// newDebugHarness is newHarness with the debug role.
func newDebugHarness(t *testing.T) *harness {
	t.Helper()
	withoutDebugRole(t)
	return newHarness(t, "DEBUG_DB_PASSWORD", testDebugPassword)
}

// withoutDebugRole removes the debug role now, in case an interrupted run left
// it, and after the test. Roles belong to the whole Postgres server, not to
// the test's database. Call it before the database is created, so that the
// database and the role's privileges in it are gone first.
func withoutDebugRole(t *testing.T) {
	t.Helper()
	drop := func() {
		if _, err := connect(t, os.Getenv(dbtest.EnvVar)).Exec(context.Background(), "DROP ROLE IF EXISTS uw_debug"); err != nil {
			t.Errorf("dropping uw_debug (if a database of an interrupted run still uses it, start a new test Postgres): %v", err)
		}
	}
	drop()
	t.Cleanup(drop)
}

// connect connects to the database at dbURL until the test ends.
func connect(t *testing.T, dbURL string) *pgx.Conn {
	t.Helper()
	conn, err := pgx.Connect(context.Background(), dbURL)
	if err != nil {
		t.Fatalf("connecting to the test database: %v", err)
	}
	t.Cleanup(func() { conn.Close(context.Background()) })
	return conn
}

// debugURL is the test database's URL with the debug role's credentials.
func (h *harness) debugURL() string { return h.roleURL("uw_debug", testDebugPassword) }

// queryStrings returns the single text column that sql selects.
func queryStrings(t *testing.T, conn *pgx.Conn, sql string) []string {
	t.Helper()
	values, err := pgx.CollectRows(mustQuery(t, conn, sql), pgx.RowTo[string])
	if err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	return values
}

func debugRoleExists(t *testing.T, dbURL string) bool {
	t.Helper()
	return len(queryStrings(t, connect(t, dbURL), "SELECT rolname::text FROM pg_roles WHERE rolname = 'uw_debug'")) > 0
}

func TestTheDebugRoleReadsTheData(t *testing.T) {
	h := newDebugHarness(t)
	a := h.createAlliance("Northern Traders")
	h.uploadOne(a.memberToken(), pngFile("read.png"))
	w := h.worker()
	w.complete(w.mustClaim(), resultDoc(ocrReading("London", "Firearms", 1234, 90, 50, 0.9)))
	h.uploadOne(a.memberToken(), pngFile("waiting.png"))

	conn := connect(t, h.debugURL())
	for sql, want := range map[string]string{
		"SELECT name FROM alliances":                                                    "Northern Traders",
		"SELECT alliance_id FROM edit_tokens LIMIT 1":                                   a.ID,
		"SELECT file_name FROM observations WHERE status = 'done'":                      "read.png",
		"SELECT price::text FROM readings":                                              "1234",
		"SELECT o.file_name FROM jobs j JOIN observations o ON o.id = j.observation_id": "waiting.png",
		"SELECT alliance_id FROM queue_turns":                                           a.ID,
		"SELECT worker_id FROM workers":                                                 "test-worker",
		"SELECT name FROM json_schemas":                                                 "result-document",
		"SELECT version FROM schema_migrations ORDER BY 1 LIMIT 1":                      "0001_alliances",
	} {
		if got := queryStrings(t, conn, sql); !slices.Equal(got, []string{want}) {
			t.Errorf("%s: %q, want %q", sql, got, want)
		}
	}
}

// Every table is either granted to the debug role or listed as hidden.
func TestTheDebugRoleReadsEveryColumnThatIsNotListedAsHidden(t *testing.T) {
	h := newDebugHarness(t)
	conn := connect(t, h.debugURL())

	hidden := queryStrings(t, conn, `
		SELECT c.relname || '.' || a.attname
		FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
		WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
		  AND a.attnum > 0 AND NOT a.attisdropped
		  AND NOT has_column_privilege(c.oid, a.attnum, 'SELECT')
		ORDER BY 1`)
	if !slices.Equal(hidden, hiddenFromDebug) {
		t.Errorf("uw_debug can't read %v, want exactly %v; grant a new table in internal/db/debug.go or list it in hiddenFromDebug",
			hidden, hiddenFromDebug)
	}

	for _, sql := range []string{
		"SELECT member_token_hash FROM alliances",
		"SELECT member_token_enc FROM alliances",
		"SELECT admin_token_hash FROM alliances",
		"SELECT * FROM alliances",
		"SELECT token_hash FROM edit_tokens",
		"SELECT * FROM edit_tokens",
	} {
		if _, err := conn.Exec(context.Background(), sql); sqlState(err) != "42501" {
			t.Errorf("%s as uw_debug: %v, want permission denied", sql, err)
		}
	}
}

func TestTheDebugRoleCannotChangeAnything(t *testing.T) {
	h := newDebugHarness(t)
	h.createAlliance("Northern Traders")
	conn := connect(t, h.debugURL())
	ctx := context.Background()

	for _, sql := range []string{"DELETE FROM jobs", "CREATE TEMPORARY TABLE t (i int)"} {
		if _, err := conn.Exec(ctx, sql); sqlState(err) != "25006" {
			t.Errorf("%s in a default transaction: %v, want refused as read-only", sql, err)
		}
	}

	// Read-only transactions are only a default, which the role can switch
	// off. What holds is that it has no privileges.
	if _, err := conn.Exec(ctx, "SET default_transaction_read_only = off"); err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{
		"INSERT INTO workers (worker_id, last_seen_at) VALUES ('w', now())",
		"UPDATE alliances SET name = 'x'",
		"DELETE FROM observations",
		"TRUNCATE jobs",
		"DROP TABLE readings",
		"CREATE TABLE t (i int)",
		"SELECT id FROM alliances FOR UPDATE",
		"SELECT nextval('queue_turn_seq')",
		"SELECT * FROM claim_job('w', interval '1 minute')",
		"SELECT extend_job(1, 1, interval '1 minute')",
		"SELECT complete_job(1, 1, '{}')",
		"SELECT fail_job(1, 1, 'x')",
		"SET ROLE uw_worker",
	} {
		if _, err := conn.Exec(ctx, sql); sqlState(err) != "42501" {
			t.Errorf("%s as uw_debug: %v, want permission denied", sql, err)
		}
	}

	if functions := queryStrings(t, conn, `
		SELECT proname::text FROM pg_proc
		WHERE pronamespace = 'public'::regnamespace AND has_function_privilege(oid, 'EXECUTE')`); len(functions) > 0 {
		t.Errorf("uw_debug may execute %v, want none", functions)
	}
	if tables := queryStrings(t, conn, `
		SELECT relname::text FROM pg_class
		WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm', 'f')
		  AND (has_table_privilege(oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
		       OR has_any_column_privilege(oid, 'INSERT, UPDATE, REFERENCES'))`); len(tables) > 0 {
		t.Errorf("uw_debug may change %v, want none", tables)
	}
}

func TestTheDebugRolesStatementsStopAfter30Seconds(t *testing.T) {
	h := newDebugHarness(t)
	conn := connect(t, h.debugURL())
	for setting, want := range map[string]string{
		"statement_timeout":             "30s",
		"default_transaction_read_only": "on",
	} {
		if got := queryStrings(t, conn, "SHOW "+setting); !slices.Equal(got, []string{want}) {
			t.Errorf("%s = %v, want %s", setting, got, want)
		}
	}
}

func TestWithoutItsPasswordTheDebugRoleDoesNotExist(t *testing.T) {
	withoutDebugRole(t)
	h := newHarness(t)
	if debugRoleExists(t, h.dbURL) {
		t.Error("the server created uw_debug without DEBUG_DB_PASSWORD")
	}
}

func TestRemovingThePasswordTakesAwayTheDebugRolesLogin(t *testing.T) {
	h := newDebugHarness(t)
	connect(t, h.debugURL())

	startServer(t, h.dbURL)
	if conn, err := pgx.Connect(context.Background(), h.debugURL()); err == nil {
		conn.Close(context.Background())
		t.Error("uw_debug can still log in after a start without DEBUG_DB_PASSWORD")
	} else if sqlState(err) != "28000" && sqlState(err) != "28P01" {
		t.Errorf("logging in: %v, want refused", err)
	}

	startServer(t, h.dbURL, "DEBUG_DB_PASSWORD", testDebugPassword)
	connect(t, h.debugURL())
}

func TestMigrateSetsUpTheDebugRole(t *testing.T) {
	withoutDebugRole(t)
	h := &harness{t: t, dbURL: dbtest.New(t)}
	ctx := context.Background()

	if err := app.Migrate(ctx, h.dbURL, db.RolePasswords{Worker: testWorkerPassword}); err != nil {
		t.Fatal(err)
	}
	if debugRoleExists(t, h.dbURL) {
		t.Error("migrate created uw_debug without its password")
	}
	if err := app.Migrate(ctx, h.dbURL, db.RolePasswords{Worker: testWorkerPassword, Debug: testDebugPassword}); err != nil {
		t.Fatal(err)
	}
	queryStrings(t, connect(t, h.debugURL()), "SELECT name FROM alliances")
}

func TestAWeakDebugPasswordStopsTheServer(t *testing.T) {
	vars := map[string]string{"DEBUG_DB_PASSWORD": "short"}
	_, err := app.LoadConfig(func(key string) string { return vars[key] })
	if err == nil || !strings.Contains(err.Error(), "DEBUG_DB_PASSWORD must be at least 16 characters long") {
		t.Errorf("LoadConfig: %v, want it to refuse DEBUG_DB_PASSWORD", err)
	}
	if strings.Contains(err.Error(), "short") {
		t.Error("the error shows the password")
	}
}
