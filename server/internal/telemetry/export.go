package telemetry

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"

	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

const (
	// exportTimeout is how long the collector may take to accept some spans.
	exportTimeout = 10 * time.Second
	// failureLogInterval is how often failed exports are logged at most.
	failureLogInterval = time.Minute
)

// newExporter returns an exporter to the collector at url. It doesn't connect
// yet, so the collector needn't run.
func newExporter(url string, now func() time.Time, logger *slog.Logger) (sdktrace.SpanExporter, error) {
	exporter, err := otlptracehttp.New(context.Background(),
		otlptracehttp.WithEndpointURL(strings.TrimRight(url, "/")+"/v1/traces"),
		otlptracehttp.WithTimeout(exportTimeout),
		// What can't be sent is dropped. The collector is on the same host, and
		// it is the one that tries again when Grafana Cloud can't be reached.
		otlptracehttp.WithRetry(otlptracehttp.RetryConfig{Enabled: false}),
	)
	if err != nil {
		return nil, err
	}
	return &loggingExporter{SpanExporter: exporter, now: now, logger: logger}, nil
}

// loggingExporter logs failed exports, once a minute at most. The SDK would
// print every one of them.
type loggingExporter struct {
	sdktrace.SpanExporter
	now    func() time.Time
	logger *slog.Logger

	mu     sync.Mutex
	logged time.Time // when a failure was last logged
}

func (e *loggingExporter) ExportSpans(ctx context.Context, spans []sdktrace.ReadOnlySpan) error {
	if err := e.SpanExporter.ExportSpans(ctx, spans); err != nil {
		e.logFailure(err)
	}
	return nil
}

func (e *loggingExporter) logFailure(err error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	now := e.now()
	if !e.logged.IsZero() && now.Sub(e.logged) < failureLogInterval {
		return
	}
	e.logged = now
	e.logger.Warn("sending traces failed", "error", err)
}
