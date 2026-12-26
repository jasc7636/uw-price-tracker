package telemetry

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"

	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

const (
	// exportTimeout is how long the collector may take to accept some spans or
	// the metrics.
	exportTimeout = 10 * time.Second
	// failureLogInterval is how often failed exports are logged at most.
	failureLogInterval = time.Minute
)

// The exporters don't connect yet, so the collector needn't run. What can't be
// sent is dropped and not sent again: the collector is on the same host, and it
// is the one that tries again when Grafana Cloud can't be reached.

// newSpanExporter returns an exporter of spans to the collector at url.
func newSpanExporter(url string, failures *failureLog) (sdktrace.SpanExporter, error) {
	exporter, err := otlptracehttp.New(context.Background(),
		otlptracehttp.WithEndpointURL(strings.TrimRight(url, "/")+"/v1/traces"),
		otlptracehttp.WithTimeout(exportTimeout),
		otlptracehttp.WithRetry(otlptracehttp.RetryConfig{Enabled: false}),
	)
	if err != nil {
		return nil, err
	}
	return &spanExporter{SpanExporter: exporter, failures: failures}, nil
}

// newMetricExporter returns an exporter of metrics to the collector at url.
func newMetricExporter(url string, failures *failureLog) (sdkmetric.Exporter, error) {
	exporter, err := otlpmetrichttp.New(context.Background(),
		otlpmetrichttp.WithEndpointURL(strings.TrimRight(url, "/")+"/v1/metrics"),
		otlpmetrichttp.WithTimeout(exportTimeout),
		otlpmetrichttp.WithRetry(otlpmetrichttp.RetryConfig{Enabled: false}),
	)
	if err != nil {
		return nil, err
	}
	return &metricExporter{Exporter: exporter, failures: failures}, nil
}

// spanExporter and metricExporter pass failures on to the failureLog. The SDK
// would print every one of them.
type spanExporter struct {
	sdktrace.SpanExporter
	failures *failureLog
}

func (e *spanExporter) ExportSpans(ctx context.Context, spans []sdktrace.ReadOnlySpan) error {
	if err := e.SpanExporter.ExportSpans(ctx, spans); err != nil {
		e.failures.log("sending traces failed", err)
	}
	return nil
}

type metricExporter struct {
	sdkmetric.Exporter
	failures *failureLog
}

func (e *metricExporter) Export(ctx context.Context, metrics *metricdata.ResourceMetrics) error {
	if err := e.Exporter.Export(ctx, metrics); err != nil {
		e.failures.log("sending metrics failed", err)
	}
	return nil
}

// failureLog logs failed exports of traces and metrics, together once a minute
// at most.
type failureLog struct {
	now    func() time.Time
	logger *slog.Logger

	mu     sync.Mutex
	logged time.Time // when a failure was last logged
}

func (l *failureLog) log(message string, err error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if !l.logged.IsZero() && now.Sub(l.logged) < failureLogInterval {
		return
	}
	l.logged = now
	l.logger.Warn(message, "error", err)
}
