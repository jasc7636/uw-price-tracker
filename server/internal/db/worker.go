package db

import (
	"context"
	_ "embed"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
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

// setUpWorkerRole creates the worker role if it doesn't exist, sets its
// password and grants it the queue functions and nothing else. Functions the
// migrations create aren't executable by PUBLIC, and the role gets no table
// privileges.
func setUpWorkerRole(ctx context.Context, tx pgx.Tx, password string) error {
	return setUpRole(ctx, tx, WorkerRole, password,
		"GRANT EXECUTE ON FUNCTION "+strings.Join(queueFunctions, ", ")+" TO "+WorkerRole)
}
