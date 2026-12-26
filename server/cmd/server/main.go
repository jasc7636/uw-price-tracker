// Command server runs the price server: it migrates the database and serves
// the API under /api/v1 until it receives SIGINT or SIGTERM.
//
// `server migrate` only migrates the database (including the database roles)
// and exits; it needs just DATABASE_URL (or the libpq variables) and
// WORKER_DB_PASSWORD, and takes DEBUG_DB_PASSWORD and MONITOR_DB_PASSWORD.
//
// `server new-admin-link <alliance-id>` gives the alliance a new admin link,
// prints it and exits; the old admin link stops working. It reads the
// server's configuration and needs the database, not a running server.
//
// Configuration comes from environment variables; see .env.example in the
// repository root.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"uncharted-waters/server/internal/app"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if len(os.Args) == 2 && os.Args[1] == "migrate" {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		if err := app.Migrate(ctx, os.Getenv("DATABASE_URL"), app.RolePasswordsFromEnv(os.Getenv)); err != nil {
			logger.Error("migrating failed", "error", err)
			os.Exit(1)
		}
		logger.Info("database migrated")
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "new-admin-link" {
		os.Exit(newAdminLink(os.Args[2:]))
	}
	if len(os.Args) > 1 {
		logger.Error("usage: server [migrate | new-admin-link <alliance-id>]")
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

// newAdminLink runs `server new-admin-link <alliance-id>`: it prints the new
// admin link on stdout, problems on stderr, and returns the exit code.
func newAdminLink(args []string) int {
	if len(args) != 1 || strings.TrimSpace(args[0]) == "" {
		fmt.Fprintln(os.Stderr, "usage: server new-admin-link <alliance-id>")
		return 2
	}
	cfg, err := app.LoadConfig(os.Getenv)
	if err != nil {
		fmt.Fprintf(os.Stderr, "new-admin-link: configuration: %v\n", err)
		return 1
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	id := strings.TrimSpace(args[0])
	link, err := app.NewAdminLink(ctx, cfg, id)
	if errors.Is(err, app.ErrUnknownAlliance) {
		fmt.Fprintf(os.Stderr, "new-admin-link: no alliance has the ID %q\n", id)
		return 1
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "new-admin-link: %v\n", err)
		return 1
	}
	fmt.Println(link)
	fmt.Fprintln(os.Stderr, "The alliance's old admin link no longer works. Its member link and edit tokens are unchanged.")
	return 0
}
