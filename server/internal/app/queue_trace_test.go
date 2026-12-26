package app_test

import (
	"context"
	"log/slog"
	"testing"
	"time"

	"uncharted-waters/server/internal/app"
	"uncharted-waters/server/internal/dbtest"
)

// tracedJob is what claim_job returns besides a claimedJob.
type tracedJob struct {
	attempt      int
	traceContext *string
	queuedAt     time.Time
}

// mustClaimTraced claims the next job the way a worker does that continues
// the upload's trace. It fails the test unless there is a job.
func (w *worker) mustClaimTraced(lease time.Duration) tracedJob {
	w.t.Helper()
	var job tracedJob
	err := w.conn.QueryRow(context.Background(),
		"SELECT attempt, trace_context, queued_at FROM claim_job($1, $2)", w.id, lease,
	).Scan(&job.attempt, &job.traceContext, &job.queuedAt)
	if err != nil {
		w.t.Fatalf("claim_job: %v", err)
	}
	return job
}

// databaseTime is the time of the database's clock, which also stamps jobs.
func (w *worker) databaseTime() time.Time {
	w.t.Helper()
	var now time.Time
	if err := w.conn.QueryRow(context.Background(), "SELECT clock_timestamp()").Scan(&now); err != nil {
		w.t.Fatal(err)
	}
	return now
}

func TestEveryAttemptGetsTheUploadsTraceContextAndTheQueuedTime(t *testing.T) {
	h := newHarness(t)
	member := h.createAlliance("Northern Traders").memberToken()
	w := h.worker()
	h.spans.Reset()
	before := w.databaseTime()
	h.uploadOne(member, pngFile("shot.png"))
	after := w.databaseTime()
	upload := h.traces()[0].request
	// The W3C's traceparent: version, trace, span, and the flag that it is recorded.
	want := "00-" + upload.SpanContext().TraceID().String() + "-" + upload.SpanContext().SpanID().String() + "-01"

	first := w.mustClaimTraced(shortLease)
	w.waitOutLease()
	second := w.mustClaimTraced(time.Minute)

	if first.attempt != 1 || second.attempt != 2 {
		t.Fatalf("claimed attempts %d and %d, want 1 and 2", first.attempt, second.attempt)
	}
	for _, job := range []tracedJob{first, second} {
		if job.traceContext == nil || *job.traceContext != want {
			t.Errorf("attempt %d: the trace context is %v, want the upload request's %s", job.attempt, job.traceContext, want)
		}
		if job.queuedAt.Before(before) || job.queuedAt.After(after) {
			t.Errorf("attempt %d: queued at %v, want between %v and %v", job.attempt, job.queuedAt, before, after)
		}
	}
}

func TestWithoutTracingAJobHasNoTraceContext(t *testing.T) {
	cfg := testConfig(t, dbtest.New(t))
	a, err := app.New(context.Background(), cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(a.Close)
	h := &harness{t: t, handler: a.Handler(), dbURL: cfg.DatabaseURL}
	h.uploadOne(h.createAlliance("Northern Traders").memberToken(), pngFile("shot.png"))

	job := h.worker().mustClaimTraced(time.Minute)

	if job.traceContext != nil {
		t.Errorf("the trace context is %q, want none", *job.traceContext)
	}
	if job.queuedAt.IsZero() {
		t.Error("the job has no queued time")
	}
}
