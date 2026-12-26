package db

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// MonitorRole is the database role the collector reads Postgres's statistics
// with. It may read none of the app's tables.
const MonitorRole = "uw_monitor"

// monitoringSchema holds the extension that counts and times queries. It isn't
// in the schema public, so that the other roles don't see its views.
const monitoringSchema = "monitoring"

// setUpMonitorRole creates the monitoring role if it doesn't exist, sets its
// password and lets it read all statistics, also those of queries. Without a
// password it takes away the login of a role that an earlier start created.
//
// The statistics of queries can only be read if Postgres loads the extension
// at its start, as in compose.yaml. Creating it needs a superuser.
func setUpMonitorRole(ctx context.Context, tx pgx.Tx, password string) error {
	if password == "" {
		return removeLogin(ctx, tx, MonitorRole)
	}
	return setUpRole(ctx, tx, MonitorRole, password,
		// The role is NOINHERIT, so the membership has to say that it counts.
		"GRANT pg_read_all_stats TO "+MonitorRole+" WITH INHERIT TRUE, SET FALSE",
		"CREATE SCHEMA IF NOT EXISTS "+monitoringSchema,
		"CREATE EXTENSION IF NOT EXISTS pg_stat_statements SCHEMA "+monitoringSchema,
		"GRANT USAGE ON SCHEMA "+monitoringSchema+" TO "+MonitorRole,
		// Its view calls this function with the rights of who reads it.
		"GRANT EXECUTE ON FUNCTION "+monitoringSchema+".pg_stat_statements(boolean) TO "+MonitorRole,
		// The size of a table can only be read when nothing locks it completely.
		// The collector gives up everything after 10 seconds.
		"ALTER ROLE "+MonitorRole+" SET lock_timeout = '2s'",
		// The collector names the extension's view without a schema.
		"ALTER ROLE "+MonitorRole+" SET search_path = "+monitoringSchema)
}
