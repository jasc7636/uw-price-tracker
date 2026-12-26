package telemetry

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
	"go.opentelemetry.io/otel/metric"
	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"
)

// WatchPool records how busy the pool of database connections is, each time
// the metrics are read. The count and the maximum have OpenTelemetry's names.
// It has none for the waits as the pool counts them.
func (t *Telemetry) WatchPool(pool *pgxpool.Pool) error {
	meter := t.Meter()
	var errs [4]error
	count, err := meter.Int64ObservableUpDownCounter("db.client.connection.count",
		metric.WithUnit("{connection}"), metric.WithDescription("Open database connections, by state."))
	errs[0] = err
	limit, err := meter.Int64ObservableUpDownCounter("db.client.connection.max",
		metric.WithUnit("{connection}"), metric.WithDescription("Most database connections the pool opens."))
	errs[1] = err
	waits, err := meter.Int64ObservableCounter("db.client.connection.waits",
		metric.WithUnit("{wait}"), metric.WithDescription("How often a query had to wait because no connection was free."))
	errs[2] = err
	waited, err := meter.Float64ObservableCounter("db.client.connection.wait_duration",
		metric.WithUnit("s"), metric.WithDescription("Total time of these waits."))
	errs[3] = err
	if err := errors.Join(errs[:]...); err != nil {
		return err
	}
	idle := metric.WithAttributes(semconv.DBClientConnectionStateIdle)
	used := metric.WithAttributes(semconv.DBClientConnectionStateUsed)
	_, err = meter.RegisterCallback(func(_ context.Context, o metric.Observer) error {
		stat := pool.Stat()
		o.ObserveInt64(count, int64(stat.IdleConns()), idle)
		o.ObserveInt64(count, int64(stat.AcquiredConns()), used)
		o.ObserveInt64(limit, int64(stat.MaxConns()))
		o.ObserveInt64(waits, stat.EmptyAcquireCount())
		o.ObserveFloat64(waited, stat.EmptyAcquireWaitTime().Seconds())
		return nil
	}, count, limit, waits, waited)
	return err
}
