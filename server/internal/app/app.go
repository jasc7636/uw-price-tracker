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
	"uncharted-waters/server/internal/media"
	"uncharted-waters/server/internal/observations"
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
	if err := db.Migrate(ctx, pool, cfg.WorkerDBPassword); err != nil {
		pool.Close()
		return nil, fmt.Errorf("migrating the database: %w", err)
	}

	now := cfg.Now
	if now == nil {
		now = time.Now
	}
	store, err := access.NewStore(pool, cfg.MemberTokenKey, now)
	if err != nil {
		pool.Close()
		return nil, err
	}
	mediaStore, err := media.New(cfg.MediaDir)
	if err != nil {
		pool.Close()
		return nil, err
	}
	handler, err := httpapi.NewHandler(httpapi.Options{
		Store:        store,
		Observations: observations.NewStore(pool),
		Media:        mediaStore,
		Domain:       cfg.Domain,
		MaxFileBytes: cfg.UploadMaxFileBytes,
		Schedule:     cfg.PriceResets,
		Now:          now,
		Logger:       logger,
	})
	if err != nil {
		pool.Close()
		return nil, err
	}
	return &App{pool: pool, handler: handler}, nil
}

// Migrate only migrates the database at databaseURL and sets up the worker
// role with workerPassword.
func Migrate(ctx context.Context, databaseURL, workerPassword string) error {
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer pool.Close()
	return db.Migrate(ctx, pool, workerPassword)
}

// Handler serves the whole site.
func (a *App) Handler() http.Handler { return a.handler }

// Close releases the database connections.
func (a *App) Close() { a.pool.Close() }
