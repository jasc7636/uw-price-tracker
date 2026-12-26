package observations

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"
)

// figuresTimeout is how long the database may take to answer with the
// figures. The server's other metrics wait for them.
const figuresTimeout = 2 * time.Second

// figures say how full the queue and the media folder are.
type figures struct {
	waiting, processing int64
	// oldestWaiting is how long ago the oldest waiting job was queued, in
	// seconds; 0 when none waits.
	oldestWaiting float64
	storedBytes   int64
}

// readFigures reads them from the database. As in claim_job, a job whose lease
// has run out is waiting.
func (s *Store) readFigures(ctx context.Context) (figures, error) {
	var f figures
	err := s.pool.QueryRow(ctx, `
		SELECT count(*) FILTER (WHERE waiting),
		       count(*) FILTER (WHERE NOT waiting),
		       coalesce(extract(epoch FROM now() - min(created_at) FILTER (WHERE waiting)), 0)::float8,
		       (SELECT coalesce(sum(media_size), 0)::bigint FROM observations WHERE media_path IS NOT NULL)
		FROM (SELECT created_at, lease_expires_at IS NULL OR lease_expires_at < now() AS waiting FROM jobs) j`,
	).Scan(&f.waiting, &f.processing, &f.oldestWaiting, &f.storedBytes)
	if err != nil {
		return figures{}, fmt.Errorf("reading the queue's figures: %w", err)
	}
	return f, nil
}

// WatchQueue records how full the queue and the media folder are, and how many
// workers there should be, each time the metrics are read. While the database
// can't be reached, it records none of them.
func (s *Store) WatchQueue(meter metric.Meter, workers int, logger *slog.Logger) error {
	var errs [4]error
	jobs, err := meter.Int64ObservableUpDownCounter("queue.jobs",
		metric.WithUnit("{job}"), metric.WithDescription("Jobs waiting for a worker or in processing, by state."))
	errs[0] = err
	oldest, err := meter.Float64ObservableGauge("queue.oldest_waiting.age",
		metric.WithUnit("s"), metric.WithDescription("Time since the oldest waiting job was queued, 0 without one."))
	errs[1] = err
	stored, err := meter.Int64ObservableUpDownCounter("media.stored",
		metric.WithUnit("By"), metric.WithDescription("Total size of the uploaded files that are kept."))
	errs[2] = err
	configured, err := meter.Int64ObservableUpDownCounter("workers.configured",
		metric.WithUnit("{worker}"), metric.WithDescription("Workers there should be, from WORKER_COUNT."))
	errs[3] = err
	if err := errors.Join(errs[:]...); err != nil {
		return err
	}
	waiting := metric.WithAttributes(attribute.String("state", "waiting"))
	processing := metric.WithAttributes(attribute.String("state", "processing"))
	_, err = meter.RegisterCallback(func(ctx context.Context, o metric.Observer) error {
		ctx, cancel := context.WithTimeout(ctx, figuresTimeout)
		defer cancel()
		f, err := s.readFigures(ctx)
		if err != nil {
			// Not returned: the server's other metrics wouldn't be sent either.
			logger.WarnContext(ctx, "measuring the queue failed", "error", err)
			return nil
		}
		o.ObserveInt64(jobs, f.waiting, waiting)
		o.ObserveInt64(jobs, f.processing, processing)
		o.ObserveFloat64(oldest, f.oldestWaiting)
		o.ObserveInt64(stored, f.storedBytes)
		o.ObserveInt64(configured, int64(workers))
		return nil
	}, jobs, oldest, stored, configured)
	return err
}
