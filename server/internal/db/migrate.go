// Package db owns the Postgres schema. Migrations are SQL files embedded in
// the binary and run when the server starts.
package db

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrations embed.FS

// migrationLock is the advisory lock key that keeps two starting servers
// from migrating at the same time.
const migrationLock int64 = 0x55570001

// Migrate applies every migration that hasn't run yet, in file name order,
// stores the shared result-document schema and sets up the worker role, the
// debug role and the monitoring role, all in one transaction. A failing
// migration leaves the schema unchanged.
func Migrate(ctx context.Context, pool *pgxpool.Pool, passwords RolePasswords) error {
	names, err := fs.Glob(migrations, "migrations/*.sql")
	if err != nil {
		return err
	}
	sort.Strings(names)

	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", migrationLock); err != nil {
			return fmt.Errorf("locking for migrations: %w", err)
		}
		if _, err := tx.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
			version    text PRIMARY KEY,
			applied_at timestamptz NOT NULL DEFAULT now()
		)`); err != nil {
			return fmt.Errorf("creating schema_migrations: %w", err)
		}
		for _, name := range names {
			version := strings.TrimSuffix(strings.TrimPrefix(name, "migrations/"), ".sql")
			var applied bool
			if err := tx.QueryRow(ctx,
				"SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE version = $1)", version,
			).Scan(&applied); err != nil {
				return err
			}
			if applied {
				continue
			}
			sql, err := migrations.ReadFile(name)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, string(sql)); err != nil {
				return fmt.Errorf("migration %s: %w", version, err)
			}
			if _, err := tx.Exec(ctx, "INSERT INTO schema_migrations (version) VALUES ($1)", version); err != nil {
				return err
			}
		}
		if err := storeResultDocumentSchema(ctx, tx); err != nil {
			return err
		}
		if err := setUpWorkerRole(ctx, tx, passwords.Worker); err != nil {
			return err
		}
		if err := setUpDebugRole(ctx, tx, passwords.Debug); err != nil {
			return err
		}
		return setUpMonitorRole(ctx, tx, passwords.Monitor)
	})
}
