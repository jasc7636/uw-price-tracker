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
	"uncharted-waters/server/internal/rules"
)

// App is a started server: migrated database, ready handler.
type App struct {
	pool         *pgxpool.Pool
	handler      http.Handler
	media        *media.Store
	observations *observations.Store
	now          func() time.Time
	logger       *slog.Logger
}

const (
	// leftoverAge is how old a media file without an observation, or a
	// temporary file, must be before the cleanup removes it.
	leftoverAge = time.Hour
	// cleanupInterval is how often RunMaintenance cleans up.
	cleanupInterval = 15 * time.Minute
)

// New loads the rules file, connects to the database, runs the migrations
// and builds the handler. A rules file that doesn't match its schema stops
// it.
func New(ctx context.Context, cfg Config, logger *slog.Logger) (*App, error) {
	gameRules, err := rules.Load(cfg.RulesFile)
	if err != nil {
		return nil, err
	}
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
	obsStore := observations.NewStore(pool, gameRules)
	handler, err := httpapi.NewHandler(httpapi.Options{
		Store:        store,
		Observations: obsStore,
		Media:        mediaStore,
		Domain:       cfg.Domain,
		Limits: httpapi.UploadLimits{
			MaxFileBytes:    cfg.UploadMaxFileBytes,
			MaxRequestBytes: cfg.UploadMaxRequestBytes,
			MaxDimension:    cfg.UploadMaxDimension,
			MaxVideo:        time.Duration(cfg.UploadMaxVideoSeconds) * time.Second,
		},
		Queue: httpapi.QueueLimits{
			Caps:        observations.Caps{PerAlliance: cfg.QueueMaxPerAlliance, Total: cfg.QueueMaxTotal},
			WorkerCount: cfg.WorkerCount,
		},
		Schedule:                 cfg.PriceResets,
		Rules:                    gameRules,
		AllianceCreationsPerHour: cfg.AllianceCreateMaxPerHour,
		Now:                      now,
		Logger:                   logger,
	})
	if err != nil {
		pool.Close()
		return nil, err
	}
	return &App{
		pool: pool, handler: handler, media: mediaStore, observations: obsStore, now: now, logger: logger,
	}, nil
}

// CleanUpMedia removes media files left over by interrupted uploads and
// deletions: temporary files, and files without an observation, once they
// are over an hour old. Files of uploads in progress are left alone.
func (a *App) CleanUpMedia(ctx context.Context) error {
	removed, err := a.media.CleanUp(ctx, a.now().Add(-leftoverAge), a.observations.Existing)
	if removed > 0 {
		a.logger.InfoContext(ctx, "removed leftover media files", "count", removed)
	}
	return err
}

// RunMaintenance cleans up the media folder now and then every 15 minutes,
// until ctx is done.
func (a *App) RunMaintenance(ctx context.Context) {
	ticker := time.NewTicker(cleanupInterval)
	defer ticker.Stop()
	for {
		if err := a.CleanUpMedia(ctx); err != nil && ctx.Err() == nil {
			a.logger.WarnContext(ctx, "cleaning up the media folder failed", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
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
