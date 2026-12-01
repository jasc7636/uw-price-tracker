package db

import (
	"bytes"
	"os"
	"testing"
)

// The server's copy of the result-document schema, which complete_job
// validates against, is the shared one. After changing the shared schema,
// copy it to internal/db/result-document.schema.json.
func TestTheResultDocumentSchemaIsTheSharedOne(t *testing.T) {
	shared, err := os.ReadFile("../../../api/result-document.schema.json")
	if err != nil {
		t.Fatalf("reading the shared schema: %v", err)
	}
	if !bytes.Equal(bytes.ReplaceAll(shared, []byte("\r\n"), []byte("\n")),
		bytes.ReplaceAll(resultDocumentSchema, []byte("\r\n"), []byte("\n"))) {
		t.Error("internal/db/result-document.schema.json differs from api/result-document.schema.json; copy the shared file")
	}
}
