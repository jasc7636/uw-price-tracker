// Package api holds the types and the strict server interface generated from
// the API contract. Don't edit api.gen.go; change the contract and regenerate.
package api

//go:generate go tool oapi-codegen -config oapi-codegen.yaml ../../../api/openapi.yaml
