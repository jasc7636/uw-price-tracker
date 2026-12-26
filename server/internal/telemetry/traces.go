package telemetry

import (
	"context"

	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
	"go.opentelemetry.io/otel/trace/noop"
)

// newTracerProvider returns nil when spans have nowhere to go. They are sent
// from a buffer of limited size, and dropped when it is full.
func newTracerProvider(opts Options, source *resource.Resource, failures *failureLog) (*sdktrace.TracerProvider, error) {
	if opts.CollectorURL == "" && opts.SpanProcessor == nil {
		return nil, nil
	}
	provider := []sdktrace.TracerProviderOption{
		sdktrace.WithResource(source),
		sdktrace.WithSampler(sdktrace.AlwaysSample()),
	}
	if opts.SpanProcessor != nil {
		provider = append(provider, sdktrace.WithSpanProcessor(opts.SpanProcessor))
	}
	if opts.CollectorURL != "" {
		exporter, err := newSpanExporter(opts.CollectorURL, failures)
		if err != nil {
			return nil, err
		}
		provider = append(provider, sdktrace.WithBatcher(exporter))
	}
	return sdktrace.NewTracerProvider(provider...), nil
}

// Tracer starts spans. While tracing is off, they are never recorded and have
// no trace ID.
func (t *Telemetry) Tracer() trace.Tracer {
	if t.tracers == nil {
		return noop.NewTracerProvider().Tracer(scope)
	}
	return t.tracers.Tracer(scope)
}

// TraceContext returns the context of ctx's span in the W3C's traceparent
// format, for a job that continues its trace. It is empty while tracing is off.
func TraceContext(ctx context.Context) string {
	carrier := propagation.MapCarrier{}
	propagation.TraceContext{}.Inject(ctx, carrier)
	return carrier["traceparent"]
}
