// Package app assembles the server: it connects to Postgres, runs the
// migrations and builds the HTTP handler, which serves the API under /api/,
// the health check at /healthz and the web app everywhere else.
package app

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"uncharted-waters/server/internal/access"
	"uncharted-waters/server/internal/db"
	"uncharted-waters/server/internal/health"
	"uncharted-waters/server/internal/httpapi"
	"uncharted-waters/server/internal/media"
	"uncharted-waters/server/internal/observations"
	"uncharted-waters/server/internal/rules"
	"uncharted-waters/server/internal/telemetry"
	"uncharted-waters/server/internal/webapp"
)

// App is a started server: migrated database, ready handler.
type App struct {
	pool         *pgxpool.Pool
	telemetry    *telemetry.Telemetry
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

// New loads the rules file and the web app, connects to the database, runs
// the migrations and builds the handler. A rules file that doesn't match its
// schema stops it, and so does a web app folder without index.html.
func New(ctx context.Context, cfg Config, logger *slog.Logger) (*App, error) {
	gameRules, err := rules.Load(cfg.RulesFile)
	if err != nil {
		return nil, err
	}
	var web http.Handler
	if cfg.WebDir != "" {
		if web, err = webapp.New(cfg.WebDir); err != nil {
			return nil, err
		}
	}
	now := cfg.Now
	if now == nil {
		now = time.Now
	}
	tel, err := telemetry.New(telemetry.Options{
		CollectorURL: cfg.CollectorURL, Now: now, Logger: logger,
		SpanProcessor: cfg.SpanProcessor, MetricReader: cfg.MetricReader,
	})
	if err != nil {
		return nil, fmt.Errorf("telemetry: %w", err)
	}
	logger = telemetry.WithTraceIDs(logger)
	poolConfig, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	poolConfig.ConnConfig.Tracer = tel.QueryTracer()
	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	if err := tel.WatchPool(pool); err != nil {
		pool.Close()
		return nil, fmt.Errorf("telemetry: %w", err)
	}
	if err := db.Migrate(ctx, pool, cfg.RolePasswords); err != nil {
		pool.Close()
		return nil, fmt.Errorf("migrating the database: %w", err)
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
	obsStore := observations.NewStore(pool, gameRules, observations.UnfinishedLimits{
		PerAlliance: cfg.UploadUnfinishedMaxPerAlliance,
		Total:       cfg.UploadUnfinishedMaxTotal,
		Expiry:      time.Duration(cfg.UploadUnfinishedMinutes) * time.Minute,
	})
	if err := obsStore.WatchQueue(tel.Meter(), cfg.WorkerCount, logger); err != nil {
		pool.Close()
		return nil, fmt.Errorf("telemetry: %w", err)
	}
	apiHandler, err := httpapi.NewHandler(httpapi.Options{
		Store:        store,
		Observations: obsStore,
		Media:        mediaStore,
		Domain:       cfg.Domain,
		Limits: httpapi.UploadLimits{
			MaxFileBytes:    cfg.UploadMaxFileBytes,
			MaxRequestBytes: cfg.UploadMaxRequestBytes,
			ChunkBytes:      cfg.UploadChunkBytes,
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
		Tracer:                   tel.Tracer(),
		Meter:                    tel.Meter(),
	})
	if err != nil {
		pool.Close()
		return nil, err
	}
	handler := apiHandler
	if web != nil {
		handler = apiOrWebApp(apiHandler, web)
	}
	handler = withHealthCheck(health.NewHandler(pool, now, logger), handler)
	return &App{
		pool: pool, telemetry: tel, handler: handler, media: mediaStore, observations: obsStore, now: now, logger: logger,
	}, nil
}

// apiOrWebApp serves the API under /api/ and the web app everywhere else. A path
// under /api/ that matches no operation is the API's: it answers a
// problem+json 404, never the app's index.
func apiOrWebApp(api, web http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if p := r.URL.Path; p == "/api" || strings.HasPrefix(p, "/api/") {
			api.ServeHTTP(w, r)
			return
		}
		web.ServeHTTP(w, r)
	})
}

// withHealthCheck serves the health check at its path and next everywhere
// else.
func withHealthCheck(check, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == health.Path {
			check.ServeHTTP(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// CleanUpMedia ends the expired uploads and removes media files left over by
// them, by interrupted uploads and by deletions: chunks without an unfinished
// upload, and, once they are over an hour old, temporary files and files and
// pictures without an observation. Files of uploads in progress are left alone.
func (a *App) CleanUpMedia(ctx context.Context) error {
	now := a.now()
	if err := a.observations.EndExpired(ctx, now); err != nil {
		return err
	}
	removed, err := a.media.CleanUp(ctx, now.Add(-leftoverAge), a.observations.Existing, a.observations.Unfinished)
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

// Migrate only migrates the database at databaseURL and sets up the database
// roles with passwords.
func Migrate(ctx context.Context, databaseURL string, passwords db.RolePasswords) error {
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer pool.Close()
	return db.Migrate(ctx, pool, passwords)
}

// ErrUnknownAlliance means no alliance has the given ID; NewAdminLink's
// error wraps it.
var ErrUnknownAlliance = access.ErrUnknownAlliance

// NewAdminLink replaces the admin token of the alliance with a fresh one,
// storing only its hash, and returns the new admin link for cfg.Domain. The
// old admin link stops working; the member link and edit tokens stay. It
// needs the database, but no running server and no migrations: it is how
// the operator recovers an alliance whose admin link was lost.
func NewAdminLink(ctx context.Context, cfg Config, allianceID string) (string, error) {
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return "", fmt.Errorf("database: %w", err)
	}
	defer pool.Close()
	store, err := access.NewStore(pool, cfg.MemberTokenKey, time.Now)
	if err != nil {
		return "", err
	}
	token, err := store.ReplaceAdminToken(ctx, allianceID)
	if err != nil {
		return "", err
	}
	return httpapi.Link(cfg.Domain, token), nil
}

// Handler serves the whole site.
func (a *App) Handler() http.Handler { return a.handler }

// Close sends the traces and metrics that are left, for a few seconds at
// most, and releases the database connections. Some of the metrics are read
// from the database, so it needs them until then.
func (a *App) Close() {
	a.telemetry.Close()
	a.pool.Close()
}
