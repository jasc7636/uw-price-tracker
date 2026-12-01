package db

import (
	"context"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// WorkerRole is the database role the OCR workers connect as. It may only
// execute the queue functions claim_job, extend_job, complete_job and
// fail_job.
const WorkerRole = "uw_worker"

// queueFunctions are the functions the worker role may execute.
var queueFunctions = []string{
	"claim_job(text, interval)",
	"extend_job(bigint, integer, interval)",
	"complete_job(bigint, integer, jsonb)",
	"fail_job(bigint, integer, text)",
}

// resultDocumentSchema is the server's copy of the shared
// api/result-document.schema.json, which complete_job validates against. A
// test fails while the copies differ, and the server image copies the shared
// file over it.
//
//go:embed result-document.schema.json
var resultDocumentSchema []byte

// storeResultDocumentSchema writes the result-document schema to the
// json_schemas table, where complete_job reads it.
func storeResultDocumentSchema(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO json_schemas (name, schema) VALUES ('result-document', $1)
		ON CONFLICT (name) DO UPDATE SET schema = EXCLUDED.schema`, string(resultDocumentSchema))
	if err != nil {
		return fmt.Errorf("storing the result-document schema: %w", err)
	}
	return nil
}

// ValidateWorkerPassword reports why password can't be the worker role's
// password, or nil.
func ValidateWorkerPassword(password string) error {
	if len(password) < 16 {
		return errors.New("must be at least 16 characters long")
	}
	for _, r := range password {
		if r < 0x21 || r > 0x7e {
			return errors.New("must consist of printable ASCII characters without spaces")
		}
	}
	return nil
}

// setUpWorkerRole creates the worker role if it doesn't exist, sets its
// password and grants it the queue functions and nothing else. Functions the
// migrations create aren't executable by PUBLIC, and the role gets no table
// privileges.
//
// The password is sent as a SCRAM-SHA-256 verifier, so the plain password
// never reaches the database or its logs.
func setUpWorkerRole(ctx context.Context, tx pgx.Tx, password string) error {
	if err := ValidateWorkerPassword(password); err != nil {
		return fmt.Errorf("worker password: %w", err)
	}
	var exists bool
	if err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1)", WorkerRole).Scan(&exists); err != nil {
		return err
	}
	role := pgx.Identifier{WorkerRole}.Sanitize()
	if !exists {
		// Roles belong to the whole Postgres server, so another database's
		// server may create it at the same moment.
		sp, err := tx.Begin(ctx)
		if err != nil {
			return err
		}
		if _, err := sp.Exec(ctx, "CREATE ROLE "+role+" LOGIN NOINHERIT"); err != nil {
			_ = sp.Rollback(ctx)
			var pgErr *pgconn.PgError
			if !errors.As(err, &pgErr) || (pgErr.Code != "42710" && pgErr.Code != "23505") {
				return fmt.Errorf("creating role %s: %w", WorkerRole, err)
			}
		} else if err := sp.Commit(ctx); err != nil {
			return err
		}
	}

	verifier, err := scramVerifier(password)
	if err != nil {
		return err
	}
	var database string
	if err := tx.QueryRow(ctx, "SELECT current_database()").Scan(&database); err != nil {
		return err
	}
	for _, stmt := range []string{
		"ALTER ROLE " + role + " LOGIN PASSWORD '" + strings.ReplaceAll(verifier, "'", "''") + "'",
		"GRANT CONNECT ON DATABASE " + pgx.Identifier{database}.Sanitize() + " TO " + role,
		"GRANT USAGE ON SCHEMA public TO " + role,
		"GRANT EXECUTE ON FUNCTION " + strings.Join(queueFunctions, ", ") + " TO " + role,
	} {
		if _, err := tx.Exec(ctx, stmt); err != nil {
			// The statement holds only the verifier, never the password.
			return fmt.Errorf("setting up role %s: %w", WorkerRole, err)
		}
	}
	return nil
}

// scramVerifier returns the SCRAM-SHA-256 verifier of password in the form
// Postgres stores (RFC 5803): SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>.
// password must be printable ASCII, for which SASLprep changes nothing.
func scramVerifier(password string) (string, error) {
	const iterations = 4096
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	salted, err := pbkdf2.Key(sha256.New, password, salt, iterations, sha256.Size)
	if err != nil {
		return "", err
	}
	clientKey := hmacSHA256(salted, "Client Key")
	storedKey := sha256.Sum256(clientKey)
	serverKey := hmacSHA256(salted, "Server Key")
	b64 := base64.StdEncoding.EncodeToString
	return fmt.Sprintf("SCRAM-SHA-256$%d:%s$%s:%s", iterations, b64(salt), b64(storedKey[:]), b64(serverKey)), nil
}

func hmacSHA256(key []byte, msg string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(msg))
	return m.Sum(nil)
}
