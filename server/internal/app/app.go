// Package app assembles the server: it connects to Postgres, runs the
// migrations and builds the HTTP handler.
package app

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"uncharted-waters/server/internal/access"
	"uncharted-waters/server/internal/db"
	"uncharted-waters/server/internal/httpapi"
)

// App is a started server: migrated database, ready handler.
type App struct {
	pool    *pgxpool.Pool
	handler http.Handler
}

// New connects to the database, runs the migrations and builds the handler.
func New(ctx context.Context, cfg Config, logger *slog.Logger) (*App, error) {
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		pool.Close()
		return nil, fmt.Errorf("migrating the database: %w", err)
	}

	store, err := access.NewStore(pool, cfg.MemberTokenKey, time.Now)
	if err != nil {
		pool.Close()
		return nil, err
	}
	handler, err := httpapi.NewHandler(httpapi.Options{Store: store, Domain: cfg.Domain, Logger: logger})
	if err != nil {
		pool.Close()
		return nil, err
	}
	return &App{pool: pool, handler: handler}, nil
}

// Handler serves the whole site.
func (a *App) Handler() http.Handler { return a.handler }

// Close releases the database connections.
func (a *App) Close() { a.pool.Close() }
