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

// optionalRoles are the database roles that exist only if their password is
// set. What each may do is tested in a file of its own.
var optionalRoles = []struct {
	name, envVar, password string
	passwords              db.RolePasswords
}{
	{"uw_debug", "DEBUG_DB_PASSWORD", testDebugPassword,
		db.RolePasswords{Worker: testWorkerPassword, Debug: testDebugPassword}},
	{"uw_monitor", "MONITOR_DB_PASSWORD", testMonitorPassword,
		db.RolePasswords{Worker: testWorkerPassword, Monitor: testMonitorPassword}},
}

// withoutRole removes the role now, in case an interrupted run left it, and
// after the test. Roles belong to the whole Postgres server, not to the test's
// database. Call it before the database is created, so that the database and
// the role's privileges in it are gone first.
func withoutRole(t *testing.T, role string) {
	t.Helper()
	drop := func() {
		if _, err := connect(t, os.Getenv(dbtest.EnvVar)).Exec(context.Background(), "DROP ROLE IF EXISTS "+role); err != nil {
			t.Errorf("dropping %s (if a database of an interrupted run still uses it, start a new test Postgres): %v", role, err)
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

// queryStrings returns the single text column that sql selects.
func queryStrings(t *testing.T, conn *pgx.Conn, sql string) []string {
	t.Helper()
	values, err := pgx.CollectRows(mustQuery(t, conn, sql), pgx.RowTo[string])
	if err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	return values
}

func roleExists(t *testing.T, dbURL, role string) bool {
	t.Helper()
	return slices.Contains(queryStrings(t, connect(t, dbURL), "SELECT rolname::text FROM pg_roles"), role)
}

func TestWithoutTheirPasswordsTheOptionalRolesDoNotExist(t *testing.T) {
	for _, role := range optionalRoles {
		withoutRole(t, role.name)
	}
	h := newHarness(t)
	for _, role := range optionalRoles {
		if roleExists(t, h.dbURL, role.name) {
			t.Errorf("the server created %s without %s", role.name, role.envVar)
		}
	}
	extensions := queryStrings(t, connect(t, h.dbURL), "SELECT extname::text FROM pg_extension")
	if slices.Contains(extensions, "pg_stat_statements") {
		t.Error("the server created pg_stat_statements without MONITOR_DB_PASSWORD")
	}
}

func TestRemovingItsPasswordTakesAwayARolesLogin(t *testing.T) {
	for _, role := range optionalRoles {
		t.Run(role.name, func(t *testing.T) {
			withoutRole(t, role.name)
			h := newHarness(t, role.envVar, role.password)
			url := h.roleURL(role.name, role.password)
			connect(t, url)

			startServer(t, h.dbURL)
			if conn, err := pgx.Connect(context.Background(), url); err == nil {
				conn.Close(context.Background())
				t.Errorf("%s can still log in after a start without %s", role.name, role.envVar)
			} else if sqlState(err) != "28000" && sqlState(err) != "28P01" {
				t.Errorf("logging in: %v, want refused", err)
			}

			startServer(t, h.dbURL, role.envVar, role.password)
			connect(t, url)
		})
	}
}

func TestMigrateSetsUpTheOptionalRoles(t *testing.T) {
	for _, role := range optionalRoles {
		t.Run(role.name, func(t *testing.T) {
			withoutRole(t, role.name)
			h := &harness{t: t, dbURL: dbtest.New(t)}
			ctx := context.Background()

			if err := app.Migrate(ctx, h.dbURL, db.RolePasswords{Worker: testWorkerPassword}); err != nil {
				t.Fatal(err)
			}
			if roleExists(t, h.dbURL, role.name) {
				t.Errorf("migrate created %s without its password", role.name)
			}
			if err := app.Migrate(ctx, h.dbURL, role.passwords); err != nil {
				t.Fatal(err)
			}
			connect(t, h.roleURL(role.name, role.password))
		})
	}
}

func TestAWeakPasswordOfAnOptionalRoleStopsTheServer(t *testing.T) {
	for _, role := range optionalRoles {
		vars := map[string]string{role.envVar: "short"}
		_, err := app.LoadConfig(func(key string) string { return vars[key] })
		if err == nil || !strings.Contains(err.Error(), role.envVar+" must be at least 16 characters long") {
			t.Errorf("LoadConfig: %v, want it to refuse %s", err, role.envVar)
		} else if strings.Contains(err.Error(), "short") {
			t.Errorf("the error shows the password: %v", err)
		}
	}
}
