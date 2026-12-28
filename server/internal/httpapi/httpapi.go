// Package httpapi serves the API contract under /api/v1. Routing, request
// decoding and response encoding are generated from the contract (package
// api); this package implements the generated strict server interface and
// wraps it in authentication, problem+json errors and access logging.
package httpapi

import (
	"errors"
	"log/slog"
	"maps"
	"net/http"
	"strings"
	"time"

	"go.opentelemetry.io/otel/metric"
	"go.opentelemetry.io/otel/trace"

	"uncharted-waters/server/internal/access"
	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/media"
	"uncharted-waters/server/internal/observations"
	"uncharted-waters/server/internal/prices"
	"uncharted-waters/server/internal/rules"
)

// BasePath is where the API is served.
const BasePath = "/api/v1"

// Options are what the API needs from the rest of the server.
type Options struct {
	Store        *access.Store
	Observations *observations.Store
	Media        *media.Store
	Domain       string // links point to https://<Domain>/
	Limits       UploadLimits
	Queue        QueueLimits
	Schedule     prices.Schedule
	Rules        *rules.Rules
	// AllianceCreationsPerHour is how many alliances one client may create
	// within an hour.
	AllianceCreationsPerHour int
	Now                      func() time.Time
	Logger                   *slog.Logger
	Tracer                   trace.Tracer
	Meter                    metric.Meter
}

// NewHandler returns the API handler.
func NewHandler(opts Options) (http.Handler, error) {
	if opts.Rules == nil {
		return nil, errors.New("httpapi: no rules")
	}
	if opts.AllianceCreationsPerHour < 1 {
		return nil, errors.New("httpapi: alliance creations per hour must be at least 1")
	}
	rules, err := accessRules()
	if err != nil {
		return nil, err
	}
	m, err := newMetrics(opts.Meter, maps.Keys(rules))
	if err != nil {
		return nil, err
	}
	srv := &Server{
		store:             opts.Store,
		observations:      opts.Observations,
		media:             opts.Media,
		domain:            opts.Domain,
		limits:            opts.Limits,
		queue:             opts.Queue,
		schedule:          opts.Schedule,
		cities:            opts.Rules.Cities,
		items:             opts.Rules.ItemNames(),
		weights:           opts.Rules.Weights(),
		allianceCreations: newCreationLimiter(opts.AllianceCreationsPerHour, opts.Now),
		now:               opts.Now,
		logger:            opts.Logger,
		metrics:           m,
		completing:        make(chan struct{}, 1),
	}

	strict := api.NewStrictHandlerWithOptions(srv, []api.StrictMiddlewareFunc{withRequest}, api.StrictHTTPServerOptions{
		RequestErrorHandlerFunc: writeBadRequest,
		ResponseErrorHandlerFunc: func(w http.ResponseWriter, r *http.Request, err error) {
			opts.Logger.ErrorContext(r.Context(), "request failed",
				"method", r.Method, "path", r.URL.Path, "error", err)
			writeProblem(w, newProblem(http.StatusInternalServerError, problemInternal, ""))
		},
	})

	mux := http.NewServeMux()
	api.HandlerWithOptions(strict, api.StdHTTPServerOptions{
		BaseURL:          BasePath,
		BaseRouter:       mux,
		ErrorHandlerFunc: writeBadRequest,
	})
	var h http.Handler = authenticate(mux, opts.Store, rules, opts.Logger)
	h = limitUploads(h, opts.Limits.MaxRequestBytes)
	h = recoverPanics(h, opts.Logger)
	// routeOf returns the path pattern of the request's operation in the
	// contract, or "" when it matches none.
	routeOf := func(r *http.Request) string {
		_, pattern := mux.Handler(r)
		if _, known := rules[pattern]; !known {
			return ""
		}
		_, route, _ := strings.Cut(pattern, " ")
		return route
	}
	h = accessLog(h, opts.Logger, routeOf)
	h = traceRequests(h, opts.Tracer, routeOf)
	return measureRequests(h, m, routeOf), nil
}
