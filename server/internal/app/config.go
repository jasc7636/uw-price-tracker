package app

import (
	"encoding/base64"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"

	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"

	"uncharted-waters/server/internal/access"
	"uncharted-waters/server/internal/db"
	"uncharted-waters/server/internal/prices"
)

// Config is the server's configuration, read from environment variables.
// No credential has a default.
type Config struct {
	// ListenAddr is the address the HTTP server listens on (LISTEN_ADDR,
	// default ":8080"). Caddy terminates TLS in front of it.
	ListenAddr string
	// DatabaseURL is the Postgres connection string (DATABASE_URL). When it is
	// empty, the standard libpq variables (PGHOST, PGUSER, PGPASSWORD,
	// PGDATABASE, PGSSLMODE, …) are used.
	DatabaseURL string
	// Domain is the public host name; links point to https://<Domain>/
	// (DOMAIN, required).
	Domain string
	// MemberTokenKey encrypts member tokens at rest (MEMBER_TOKEN_KEY,
	// required: 32 bytes, base64).
	MemberTokenKey []byte
	// RolePasswords are the passwords of the database roles the server sets up
	// at startup: the one the OCR workers connect as (WORKER_DB_PASSWORD,
	// required), the read-only one for debugging (DEBUG_DB_PASSWORD), and the
	// one the collector reads Postgres's statistics with (MONITOR_DB_PASSWORD).
	// Without a password, nobody can log in as one of the last two.
	RolePasswords db.RolePasswords
	// MediaDir is the folder uploaded files are kept in (MEDIA_DIR,
	// required). The workers read it at the same paths.
	MediaDir string
	// WorkerCount is the number of OCR worker processes (WORKER_COUNT,
	// default 1). It feeds the Retry-After estimate of a full queue,
	// and is sent as a metric.
	WorkerCount int
	// AllianceCreateMaxPerHour is how many alliances one client (IP address,
	// IPv6 /64 network) may create within an hour
	// (ALLIANCE_CREATE_MAX_PER_HOUR, default 5).
	AllianceCreateMaxPerHour int
	// QueueMaxPerAlliance is how many files of one alliance may wait for or
	// be in processing (QUEUE_MAX_PER_ALLIANCE, default 30).
	QueueMaxPerAlliance int
	// QueueMaxTotal is how many files of all alliances together may wait for
	// or be in processing (QUEUE_MAX_TOTAL, default 150).
	QueueMaxTotal int
	// UploadMaxFileBytes is the largest file accepted (UPLOAD_MAX_FILE_BYTES,
	// default 500 MB).
	UploadMaxFileBytes int64
	// UploadMaxRequestBytes is the largest upload request body accepted, all
	// files together (UPLOAD_MAX_REQUEST_BYTES, default 100 MB); a larger
	// request gets 413.
	UploadMaxRequestBytes int64
	// UploadChunkBytes is the size of each chunk of a file that is sent in
	// chunks (UPLOAD_CHUNK_BYTES, default 50 MB). A chunk is one request, so
	// it must not be over UploadMaxRequestBytes.
	UploadChunkBytes int64
	// UploadUnfinishedMaxPerAlliance is how many unfinished uploads, of files sent in
	// chunks, one alliance may have (UPLOAD_UNFINISHED_MAX_PER_ALLIANCE,
	// default 5).
	UploadUnfinishedMaxPerAlliance int
	// UploadUnfinishedMaxTotal is how many unfinished uploads all alliances together
	// may have (UPLOAD_UNFINISHED_MAX_TOTAL, default 20).
	UploadUnfinishedMaxTotal int
	// UploadUnfinishedMinutes is how long after its last whole chunk an unfinished
	// upload expires, or after its start when there is none. An accepted one
	// can be completed again for as long (UPLOAD_UNFINISHED_MINUTES, default 30).
	UploadUnfinishedMinutes int
	// UploadMaxDimension is the largest width or height in pixels of an
	// image or video (UPLOAD_MAX_DIMENSION, default 4096), compared against
	// the longer side.
	UploadMaxDimension int
	// UploadMaxVideoSeconds is the longest video accepted
	// (UPLOAD_MAX_VIDEO_SECONDS, default 180).
	UploadMaxVideoSeconds int
	// PriceResets is the price reset schedule (PRICE_RESET_TIMES_UTC, default
	// 08:00,11:00,14:00,17:00,20:00).
	PriceResets prices.Schedule
	// RulesFile is the shared rules file (RULES_FILE); empty means the copy
	// built into the server. It is checked against its schema at startup.
	RulesFile string
	// WebDir is the folder of the built web app (WEB_DIR), served at / on
	// the same origin as the API. Empty means the API only. The image sets
	// it.
	WebDir string
	// CollectorURL is the address of the OpenTelemetry collector that gets the
	// traces and metrics, over HTTP (OTEL_EXPORTER_OTLP_ENDPOINT). Empty means
	// that neither are recorded.
	CollectorURL string

	// Now is the clock; nil means time.Now. Not read from the environment.
	Now func() time.Time
	// SpanProcessor gets every span of the server's traces, for tests; nil
	// means none. Not read from the environment.
	SpanProcessor sdktrace.SpanProcessor
	// MetricReader reads the server's metrics, for tests; nil means none. Not
	// read from the environment.
	MetricReader sdkmetric.Reader
}

// LoadConfig reads the configuration through getenv, usually os.Getenv.
func LoadConfig(getenv func(string) string) (Config, error) {
	cfg := Config{
		ListenAddr:  getenv("LISTEN_ADDR"),
		DatabaseURL: getenv("DATABASE_URL"),
		Domain:      strings.TrimSpace(getenv("DOMAIN")),
		RulesFile:   strings.TrimSpace(getenv("RULES_FILE")),
		WebDir:      strings.TrimSpace(getenv("WEB_DIR")),
	}
	if cfg.ListenAddr == "" {
		cfg.ListenAddr = ":8080"
	}

	var errs []error
	if cfg.Domain == "" {
		errs = append(errs, errors.New("DOMAIN is required"))
	} else if strings.ContainsAny(cfg.Domain, "/#?@ ") {
		errs = append(errs, fmt.Errorf("DOMAIN must be a bare host name, got %q", cfg.Domain))
	}

	key := strings.TrimSpace(getenv("MEMBER_TOKEN_KEY"))
	if key == "" {
		errs = append(errs, errors.New("MEMBER_TOKEN_KEY is required (32 random bytes, base64; e.g. `openssl rand -base64 32`)"))
	} else if k, err := base64.StdEncoding.DecodeString(key); err != nil || len(k) != access.KeySize {
		errs = append(errs, fmt.Errorf("MEMBER_TOKEN_KEY must be %d bytes, base64-encoded", access.KeySize))
	} else {
		cfg.MemberTokenKey = k
	}

	cfg.RolePasswords = RolePasswordsFromEnv(getenv)
	if cfg.RolePasswords.Worker == "" {
		errs = append(errs, errors.New("WORKER_DB_PASSWORD is required (e.g. `openssl rand -hex 32`)"))
	} else if err := db.ValidateRolePassword(cfg.RolePasswords.Worker); err != nil {
		errs = append(errs, fmt.Errorf("WORKER_DB_PASSWORD %w", err))
	}
	for _, optional := range []struct{ name, password string }{
		{"DEBUG_DB_PASSWORD", cfg.RolePasswords.Debug},
		{"MONITOR_DB_PASSWORD", cfg.RolePasswords.Monitor},
	} {
		if optional.password == "" {
			continue
		}
		if err := db.ValidateRolePassword(optional.password); err != nil {
			errs = append(errs, fmt.Errorf("%s %w", optional.name, err))
		}
	}

	cfg.MediaDir = strings.TrimSpace(getenv("MEDIA_DIR"))
	if cfg.MediaDir == "" {
		errs = append(errs, errors.New("MEDIA_DIR is required"))
	}

	var err error
	if cfg.WorkerCount, err = intVar(getenv, "WORKER_COUNT", 1, 1, 1000); err != nil {
		errs = append(errs, err)
	}
	if cfg.AllianceCreateMaxPerHour, err = intVar(getenv, "ALLIANCE_CREATE_MAX_PER_HOUR", 5, 1, 1_000_000); err != nil {
		errs = append(errs, err)
	}
	if cfg.QueueMaxPerAlliance, err = intVar(getenv, "QUEUE_MAX_PER_ALLIANCE", 30, 1, 1_000_000); err != nil {
		errs = append(errs, err)
	}
	if cfg.QueueMaxTotal, err = intVar(getenv, "QUEUE_MAX_TOTAL", 150, 1, 1_000_000); err != nil {
		errs = append(errs, err)
	}
	maxFile, err := intVar(getenv, "UPLOAD_MAX_FILE_BYTES", 500_000_000, 1, 1<<40)
	if err != nil {
		errs = append(errs, err)
	}
	cfg.UploadMaxFileBytes = int64(maxFile)
	maxRequest, err := intVar(getenv, "UPLOAD_MAX_REQUEST_BYTES", 100_000_000, 1, 1<<40)
	if err != nil {
		errs = append(errs, err)
	}
	cfg.UploadMaxRequestBytes = int64(maxRequest)
	chunk, err := intVar(getenv, "UPLOAD_CHUNK_BYTES", 50_000_000, 1, 1<<40)
	if err != nil {
		errs = append(errs, err)
	}
	cfg.UploadChunkBytes = int64(chunk)
	if maxRequest > 0 && chunk > maxRequest { // 0: not a valid number, reported already
		errs = append(errs, fmt.Errorf(
			"UPLOAD_CHUNK_BYTES (%d) must not be over UPLOAD_MAX_REQUEST_BYTES (%d): a chunk is one request", chunk, maxRequest))
	}
	if cfg.UploadUnfinishedMaxPerAlliance, err = intVar(getenv, "UPLOAD_UNFINISHED_MAX_PER_ALLIANCE", 5, 1, 1_000_000); err != nil {
		errs = append(errs, err)
	}
	if cfg.UploadUnfinishedMaxTotal, err = intVar(getenv, "UPLOAD_UNFINISHED_MAX_TOTAL", 20, 1, 1_000_000); err != nil {
		errs = append(errs, err)
	}
	if cfg.UploadUnfinishedMinutes, err = intVar(getenv, "UPLOAD_UNFINISHED_MINUTES", 30, 1, 1440); err != nil {
		errs = append(errs, err)
	}
	if cfg.UploadMaxDimension, err = intVar(getenv, "UPLOAD_MAX_DIMENSION", 4096, 1, 1<<16); err != nil {
		errs = append(errs, err)
	}
	if cfg.UploadMaxVideoSeconds, err = intVar(getenv, "UPLOAD_MAX_VIDEO_SECONDS", 180, 1, 86400); err != nil {
		errs = append(errs, err)
	}

	cfg.CollectorURL = strings.TrimSpace(getenv("OTEL_EXPORTER_OTLP_ENDPOINT"))
	if cfg.CollectorURL != "" {
		u, err := url.Parse(cfg.CollectorURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			errs = append(errs, fmt.Errorf(
				"OTEL_EXPORTER_OTLP_ENDPOINT must be an address like http://alloy:4318, got %q", cfg.CollectorURL))
		}
	}

	resets := strings.TrimSpace(getenv("PRICE_RESET_TIMES_UTC"))
	if resets == "" {
		resets = "08:00,11:00,14:00,17:00,20:00"
	}
	if cfg.PriceResets, err = prices.ParseSchedule(resets); err != nil {
		errs = append(errs, fmt.Errorf("PRICE_RESET_TIMES_UTC: %w", err))
	}

	return cfg, errors.Join(errs...)
}

// RolePasswordsFromEnv reads the database roles' passwords through getenv, without
// checking them. `server migrate` needs nothing else of the configuration.
func RolePasswordsFromEnv(getenv func(string) string) db.RolePasswords {
	return db.RolePasswords{
		Worker:  getenv("WORKER_DB_PASSWORD"),
		Debug:   getenv("DEBUG_DB_PASSWORD"),
		Monitor: getenv("MONITOR_DB_PASSWORD"),
	}
}

// intVar reads an integer variable between lo and hi, with a default.
func intVar(getenv func(string) string, name string, def, lo, hi int) (int, error) {
	raw := strings.TrimSpace(getenv(name))
	if raw == "" {
		return def, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < lo || n > hi {
		return 0, fmt.Errorf("%s must be a whole number from %d to %d, got %q", name, lo, hi, raw)
	}
	return n, nil
}
