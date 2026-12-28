package db

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// DebugRole is the database role developers look into the database with. It
// may only SELECT, and not the token hashes or the encrypted member token.
const DebugRole = "uw_debug"

// debugGrants are what the debug role may SELECT. A new table is hidden from
// it until it is added here; a test fails until it is either added or listed
// as hidden. The two tables that hold tokens are granted by column, so a new
// column of theirs is hidden too.
const debugGrants = `
	GRANT SELECT ON observations, readings, jobs, queue_turns, workers, json_schemas, schema_migrations, chunked_uploads TO ` + DebugRole + `;
	GRANT SELECT (id, name, created_at) ON alliances TO ` + DebugRole + `;
	GRANT SELECT (id, alliance_id, created_at) ON edit_tokens TO ` + DebugRole

// setUpDebugRole creates the debug role if it doesn't exist, sets its password
// and gives it debugGrants and nothing else. Without a password it takes away
// the login of a role that an earlier start created.
//
// The role can change the two settings in its session. They guard against
// mistakes; the missing privileges are what protects the app's data. What
// Postgres allows everyone stays possible then: temporary tables and large
// objects.
func setUpDebugRole(ctx context.Context, tx pgx.Tx, password string) error {
	if password == "" {
		return removeLogin(ctx, tx, DebugRole)
	}
	return setUpRole(ctx, tx, DebugRole, password,
		"ALTER ROLE "+DebugRole+" SET default_transaction_read_only = on",
		"ALTER ROLE "+DebugRole+" SET statement_timeout = '30s'",
		// Also takes back what an earlier version granted.
		"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "+DebugRole,
		debugGrants)
}
