package db

import (
	"context"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// RolePasswords are the passwords of the database roles the server sets up.
type RolePasswords struct {
	// Worker is the password of WorkerRole; required.
	Worker string
	// Debug is the password of DebugRole. Empty means that nobody can log in
	// as this role.
	Debug string
	// Monitor is the password of MonitorRole. Empty means that nobody can log
	// in as this role.
	Monitor string
}

// ValidateRolePassword reports why password can't be a role's password, or
// nil.
func ValidateRolePassword(password string) error {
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

// setUpRole creates the role if it doesn't exist, sets its password, lets it
// connect to this database and runs the statements that give it its
// privileges and settings. Role names are constants that need no quoting.
//
// The password is sent as a SCRAM-SHA-256 verifier, so the plain password
// never reaches the database or its logs.
func setUpRole(ctx context.Context, tx pgx.Tx, role, password string, statements ...string) error {
	if err := ValidateRolePassword(password); err != nil {
		return fmt.Errorf("password of role %s: %w", role, err)
	}
	exists, err := roleExists(ctx, tx, role)
	if err != nil {
		return err
	}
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
				return fmt.Errorf("creating role %s: %w", role, err)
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
	for _, stmt := range append([]string{
		"ALTER ROLE " + role + " LOGIN PASSWORD '" + strings.ReplaceAll(verifier, "'", "''") + "'",
		"GRANT CONNECT ON DATABASE " + pgx.Identifier{database}.Sanitize() + " TO " + role,
		"GRANT USAGE ON SCHEMA public TO " + role,
	}, statements...) {
		if _, err := tx.Exec(ctx, stmt); err != nil {
			// The statement holds only the verifier, never the password.
			return fmt.Errorf("setting up role %s: %w", role, err)
		}
	}
	return nil
}

// removeLogin takes away the role's login and password, if the role exists.
// Sessions that are already open stay open.
func removeLogin(ctx context.Context, tx pgx.Tx, role string) error {
	exists, err := roleExists(ctx, tx, role)
	if err != nil || !exists {
		return err
	}
	if _, err := tx.Exec(ctx, "ALTER ROLE "+role+" NOLOGIN PASSWORD NULL"); err != nil {
		return fmt.Errorf("taking away the login of role %s: %w", role, err)
	}
	return nil
}

func roleExists(ctx context.Context, tx pgx.Tx, role string) (exists bool, err error) {
	err = tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1)", role).Scan(&exists)
	return exists, err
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
