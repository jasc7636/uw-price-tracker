// Command server runs the price server: it migrates the database and serves
// the API under /api/v1 until it receives SIGINT or SIGTERM.
//
// `server migrate` only migrates the database (including the worker role)
// and exits; it needs just DATABASE_URL (or the libpq variables) and
// WORKER_DB_PASSWORD.
//
// Configuration comes from environment variables; see .env.example in the
// repository root.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"uncharted-waters/server/internal/app"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if len(os.Args) == 2 && os.Args[1] == "migrate" {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		if err := app.Migrate(ctx, os.Getenv("DATABASE_URL"), os.Getenv("WORKER_DB_PASSWORD")); err != nil {
			logger.Error("migrating failed", "error", err)
			os.Exit(1)
		}
		logger.Info("database migrated")
		return
	}
	if len(os.Args) > 1 {
		logger.Error("usage: server [migrate]")
		os.Exit(2)
	}
	if err := run(logger); err != nil {
		logger.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	cfg, err := app.LoadConfig(os.Getenv)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	startCtx, cancel := context.WithTimeout(ctx, time.Minute)
	a, err := app.New(startCtx, cfg, logger)
	cancel()
	if err != nil {
		return err
	}
	defer a.Close()
	maintenance := make(chan struct{})
	go func() {
		defer close(maintenance)
		a.RunMaintenance(ctx)
	}()
	// Before a.Close: the cleanup may be using the database.
	defer func() {
		stop()
		<-maintenance
	}()

	srv := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           a.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		// No read or write timeout: uploads and media responses stream large
		// bodies.
		ErrorLog: slog.NewLogLogger(logger.Handler(), slog.LevelWarn),
	}

	errc := make(chan error, 1)
	go func() {
		logger.Info("listening", "addr", cfg.ListenAddr)
		errc <- srv.ListenAndServe()
	}()

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}

	logger.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return err
	}
	if err := <-errc; !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
