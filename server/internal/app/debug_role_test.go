package app_test

import (
	"context"
	"slices"
	"testing"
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
	withoutRole(t, "uw_debug")
	return newHarness(t, "DEBUG_DB_PASSWORD", testDebugPassword)
}

// debugURL is the test database's URL with the debug role's credentials.
func (h *harness) debugURL() string { return h.roleURL("uw_debug", testDebugPassword) }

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
