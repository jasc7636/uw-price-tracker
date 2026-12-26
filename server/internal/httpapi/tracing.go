package httpapi

import (
	"net/http"
	"slices"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"
	"go.opentelemetry.io/otel/trace"
)

var knownMethods = []string{
	http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch,
	http.MethodDelete, http.MethodConnect, http.MethodOptions, http.MethodTrace,
}

// methodOf is the request's method as an attribute. One that isn't known, and
// could be anything, is recorded as _OTHER.
func methodOf(r *http.Request) (method attribute.KeyValue, known bool) {
	if !slices.Contains(knownMethods, r.Method) {
		return semconv.HTTPRequestMethodOther, false
	}
	return semconv.HTTPRequestMethodKey.String(r.Method), true
}

// traceRequests gives every request a trace of its own, named after its method
// and route pattern. A trace header sent by the client is never read. The raw
// URL and headers must never be recorded: they can hold a token.
func traceRequests(next http.Handler, tracer trace.Tracer, routeOf func(*http.Request) string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		method, known := methodOf(r)
		name := "HTTP" // OpenTelemetry's name for a method that isn't known
		if known {
			name = r.Method
		}
		attributes := []attribute.KeyValue{method}
		if route := routeOf(r); route != "" {
			name += " " + route
			attributes = append(attributes, semconv.HTTPRoute(route))
		}
		ctx, span := tracer.Start(r.Context(), name, trace.WithNewRoot(),
			trace.WithSpanKind(trace.SpanKindServer), trace.WithAttributes(attributes...))
		defer span.End()

		rec := &statusRecorder{ResponseWriter: w}
		next.ServeHTTP(rec, r.WithContext(ctx))

		status := rec.statusSent()
		span.SetAttributes(semconv.HTTPResponseStatusCode(status))
		if status >= http.StatusInternalServerError {
			span.SetStatus(codes.Error, "")
		}
	})
}
