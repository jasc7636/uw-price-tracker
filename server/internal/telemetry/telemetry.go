// Package telemetry records the server's traces and metrics with
// OpenTelemetry. It holds what isn't tied to HTTP: where they go, the spans of
// database queries, the trace ID in log lines, the trace context that jobs
// store, and the metrics of the connection pool and the Go runtime.
package telemetry

import (
	"context"
	"log/slog"
	"sync"
	"time"

	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"
)

// closeTimeout is how long Close waits for the last spans and metrics to be sent.
const closeTimeout = 3 * time.Second

// scope names this server's own instruments and spans, as opposed to those of
// a library.
const scope = "uncharted-waters/server"

// Options say where spans and metrics go.
type Options struct {
	// CollectorURL is the base address of an OpenTelemetry collector that takes
	// OTLP over HTTP. Empty: nothing is sent.
	CollectorURL string
	// Now is the clock for how often failed exports are logged in Logger.
	Now    func() time.Time
	Logger *slog.Logger
	// SpanProcessor gets every span, in tests. May be nil.
	SpanProcessor sdktrace.SpanProcessor
	// MetricReader reads the metrics, in tests. May be nil.
	MetricReader sdkmetric.Reader
}

// Telemetry records spans and metrics, or nothing if there is nowhere to send
// them.
type Telemetry struct {
	tracers *sdktrace.TracerProvider // nil: tracing is off
	meters  *sdkmetric.MeterProvider // nil: metrics are off
}

// New sets up traces and metrics. Both are sent in the background, and dropped
// when the collector doesn't take them.
func New(opts Options) (*Telemetry, error) {
	source := resource.NewSchemaless(semconv.ServiceName("server"))
	failures := &failureLog{now: opts.Now, logger: opts.Logger}
	tracers, err := newTracerProvider(opts, source, failures)
	if err != nil {
		return nil, err
	}
	meters, err := newMeterProvider(opts, source, failures)
	if err != nil {
		return nil, err
	}
	return &Telemetry{tracers: tracers, meters: meters}, nil
}

// Close sends the spans and metrics that are left, for a few seconds at most.
func (t *Telemetry) Close() {
	ctx, cancel := context.WithTimeout(context.Background(), closeTimeout)
	defer cancel()
	// At the same time, so that neither uses up the other's time.
	var wg sync.WaitGroup
	if t.tracers != nil {
		wg.Go(func() { _ = t.tracers.Shutdown(ctx) })
	}
	if t.meters != nil {
		wg.Go(func() { _ = t.meters.Shutdown(ctx) })
	}
	wg.Wait()
}
