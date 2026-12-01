// Package dbtest gives tests a real, throwaway Postgres database.
//
// TEST_DATABASE_URL names a Postgres server and a user allowed to create
// databases, for example
//
//	postgres://postgres:test@127.0.0.1:55432/postgres?sslmode=disable
//
// Each call to New creates a fresh, empty database on that server and drops
// it when the test ends. Tests fail when the variable isn't set: the server's
// tests never run against a mock of the database.
package dbtest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// EnvVar names the variable that points to the test Postgres server.
const EnvVar = "TEST_DATABASE_URL"

// New creates an empty database for this test and returns its connection URL.
// The database is dropped when the test and its subtests have finished.
func New(t testing.TB) string {
	t.Helper()
	adminURL := os.Getenv(EnvVar)
	if adminURL == "" {
		t.Fatalf("%s is not set. Start a throwaway Postgres, for example\n"+
			"  docker run -d --rm --name uw-test-pg -p 55432:5432 -e POSTGRES_PASSWORD=test postgres:18.7-alpine\n"+
			"and set %s=postgres://postgres:test@127.0.0.1:55432/postgres?sslmode=disable",
			EnvVar, EnvVar)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	admin, err := pgx.Connect(ctx, adminURL)
	if err != nil {
		t.Fatalf("connecting to %s: %v", EnvVar, err)
	}
	defer admin.Close(ctx)

	suffix := make([]byte, 8)
	_, _ = rand.Read(suffix)
	name := "uwtest_" + hex.EncodeToString(suffix)
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatalf("creating database %s: %v", name, err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		conn, err := pgx.Connect(ctx, adminURL)
		if err != nil {
			t.Errorf("connecting to drop database %s: %v", name, err)
			return
		}
		defer conn.Close(ctx)
		if _, err := conn.Exec(ctx, "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)"); err != nil {
			t.Errorf("dropping database %s: %v", name, err)
		}
	})

	u, err := url.Parse(adminURL)
	if err != nil || u.Scheme == "" {
		t.Fatalf("%s must be a postgres:// URL", EnvVar)
	}
	u.Path = "/" + name
	return u.String()
}
