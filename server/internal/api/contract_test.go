package api

import (
	"context"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
)

// The embedded contract is a valid OpenAPI 3.0.3 document, and every example
// in it matches its schema.
func TestContractIsValid(t *testing.T) {
	doc, err := GetSwagger()
	if err != nil {
		t.Fatalf("loading the embedded contract: %v", err)
	}
	if doc.OpenAPI != "3.0.3" {
		t.Errorf("openapi = %q, want 3.0.3", doc.OpenAPI)
	}
	if err := doc.Validate(context.Background(), openapi3.EnableExamplesValidation()); err != nil {
		t.Errorf("contract is invalid: %v", err)
	}
}
