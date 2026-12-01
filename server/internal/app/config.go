package app

import (
	"encoding/base64"
	"errors"
	"fmt"
	"strings"

	"uncharted-waters/server/internal/access"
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
}

// LoadConfig reads the configuration through getenv, usually os.Getenv.
func LoadConfig(getenv func(string) string) (Config, error) {
	cfg := Config{
		ListenAddr:  getenv("LISTEN_ADDR"),
		DatabaseURL: getenv("DATABASE_URL"),
		Domain:      strings.TrimSpace(getenv("DOMAIN")),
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

	return cfg, errors.Join(errs...)
}
