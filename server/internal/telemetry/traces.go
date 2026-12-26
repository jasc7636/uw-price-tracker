// Package telemetry records the server's traces with OpenTelemetry. It holds
// what isn't tied to HTTP: where traces go, the spans of database queries, the
// trace ID in log lines, and the trace context that jobs store.
package telemetry

import (
	"context"
	"log/slog"
	"time"

	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"
	"go.opentelemetry.io/otel/trace"
	"go.opentelemetry.io/otel/trace/noop"
)

// closeTimeout is how long Close waits for the last spans to be sent.
const closeTimeout = 3 * time.Second

// Options say where spans go.
type Options struct {
	// CollectorURL is the base address of an OpenTelemetry collector that takes
	// OTLP over HTTP. Empty: nothing is sent.
	CollectorURL string
	// Now is the clock for how often failed exports are logged in Logger.
	Now    func() time.Time
	Logger *slog.Logger
	// SpanProcessor gets every span, in tests. May be nil.
	SpanProcessor sdktrace.SpanProcessor
}

// Traces records spans, or nothing if there is nowhere to send them.
type Traces struct {
	provider *sdktrace.TracerProvider // nil: tracing is off
}

// NewTraces sets up tracing. Spans are sent in the background from a buffer of
// limited size, and dropped when it is full.
func NewTraces(opts Options) (*Traces, error) {
	if opts.CollectorURL == "" && opts.SpanProcessor == nil {
		return &Traces{}, nil
	}
	provider := []sdktrace.TracerProviderOption{
		sdktrace.WithResource(resource.NewSchemaless(semconv.ServiceName("server"))),
		sdktrace.WithSampler(sdktrace.AlwaysSample()),
	}
	if opts.SpanProcessor != nil {
		provider = append(provider, sdktrace.WithSpanProcessor(opts.SpanProcessor))
	}
	if opts.CollectorURL != "" {
		exporter, err := newExporter(opts.CollectorURL, opts.Now, opts.Logger)
		if err != nil {
			return nil, err
		}
		provider = append(provider, sdktrace.WithBatcher(exporter))
	}
	return &Traces{provider: sdktrace.NewTracerProvider(provider...)}, nil
}

// Tracer starts spans. While tracing is off, they are never recorded and have
// no trace ID.
func (t *Traces) Tracer() trace.Tracer {
	const name = "uncharted-waters/server"
	if t.provider == nil {
		return noop.NewTracerProvider().Tracer(name)
	}
	return t.provider.Tracer(name)
}

// TraceContext returns the context of ctx's span in the W3C's traceparent
// format, for a job that continues its trace. It is empty while tracing is off.
func TraceContext(ctx context.Context) string {
	carrier := propagation.MapCarrier{}
	propagation.TraceContext{}.Inject(ctx, carrier)
	return carrier["traceparent"]
}

// Close sends the spans that are left, for a few seconds at most.
func (t *Traces) Close() {
	if t.provider == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), closeTimeout)
	defer cancel()
	_ = t.provider.Shutdown(ctx)
}
