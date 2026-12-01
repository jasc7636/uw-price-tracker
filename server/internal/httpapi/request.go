package httpapi

import (
	"context"
	"mime"
	"net/http"
	"strconv"
	"strings"

	"uncharted-waters/server/internal/api"
)

type requestKey struct{}

// withRequest is a strict-server middleware that puts the HTTP request in
// the context, for the few operations that need a header the contract
// doesn't list (Accept, the conditional request headers).
func withRequest(f api.StrictHandlerFunc, _ string) api.StrictHandlerFunc {
	return func(ctx context.Context, w http.ResponseWriter, r *http.Request, request any) (any, error) {
		return f(context.WithValue(ctx, requestKey{}, r), w, r, request)
	}
}

// requestFrom returns the HTTP request withRequest put in ctx.
func requestFrom(ctx context.Context) (*http.Request, bool) {
	r, ok := ctx.Value(requestKey{}).(*http.Request)
	return r, ok
}

// wantsCSV reports whether the response should be CSV: the format
// parameter decides when given, else the Accept header, when it prefers
// text/csv to JSON. A wildcard loses a tie to text/csv, which is more
// specific.
func wantsCSV(ctx context.Context, format *string) bool {
	if format != nil {
		return *format == "csv"
	}
	r, ok := requestFrom(ctx)
	if !ok {
		return false
	}
	csvQ, jsonQ, wildcardQ := 0.0, 0.0, 0.0
	for _, accept := range r.Header.Values("Accept") {
		for part := range strings.SplitSeq(accept, ",") {
			mediaType, params, err := mime.ParseMediaType(strings.TrimSpace(part))
			if err != nil {
				continue
			}
			q := 1.0
			if v, ok := params["q"]; ok {
				if parsed, err := strconv.ParseFloat(v, 64); err == nil {
					q = parsed
				}
			}
			switch mediaType {
			case "text/csv":
				csvQ = max(csvQ, q)
			case "application/json":
				jsonQ = max(jsonQ, q)
			case "application/*", "*/*":
				wildcardQ = max(wildcardQ, q)
			}
		}
	}
	return csvQ > 0 && csvQ > jsonQ && csvQ >= wildcardQ
}
