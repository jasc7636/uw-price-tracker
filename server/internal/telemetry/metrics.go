package telemetry

import (
	"fmt"

	"go.opentelemetry.io/contrib/instrumentation/runtime"
	"go.opentelemetry.io/otel/metric"
	"go.opentelemetry.io/otel/metric/noop"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/exemplar"
	"go.opentelemetry.io/otel/sdk/resource"
)

// newMeterProvider returns nil when metrics have nowhere to go. They are sent
// once a minute. Every count is the total since the start, so a failed export only
// leaves a gap, unless the server stops before the next one. The metrics of the
// Go runtime are included.
func newMeterProvider(opts Options, source *resource.Resource, failures *failureLog) (*sdkmetric.MeterProvider, error) {
	if opts.CollectorURL == "" && opts.MetricReader == nil {
		return nil, nil
	}
	options := []sdkmetric.Option{
		sdkmetric.WithResource(source),
		// No trace IDs next to the values: nothing uses them.
		sdkmetric.WithExemplarFilter(exemplar.AlwaysOffFilter),
	}
	if opts.MetricReader != nil {
		options = append(options, sdkmetric.WithReader(opts.MetricReader))
	}
	if opts.CollectorURL != "" {
		exporter, err := newMetricExporter(opts.CollectorURL, failures)
		if err != nil {
			return nil, err
		}
		options = append(options, sdkmetric.WithReader(sdkmetric.NewPeriodicReader(exporter)))
	}
	provider := sdkmetric.NewMeterProvider(options...)
	if err := runtime.Start(runtime.WithMeterProvider(provider)); err != nil {
		return nil, fmt.Errorf("metrics of the Go runtime: %w", err)
	}
	return provider, nil
}

// Meter creates the instruments that record metrics. While metrics are off,
// they record nothing.
func (t *Telemetry) Meter() metric.Meter {
	if t.meters == nil {
		return noop.NewMeterProvider().Meter(scope)
	}
	return t.meters.Meter(scope)
}
