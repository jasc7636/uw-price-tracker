package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"iter"
	"net/http"
	"strings"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"
	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"

	"uncharted-waters/server/internal/api"
	"uncharted-waters/server/internal/observations"
)

// metrics are what the API counts and measures. No label may tell who a
// request came from: no alliance, observation, token or address.
type metrics struct {
	requests  metric.Float64Histogram
	failures  metric.Int64Counter
	problems  metric.Int64Counter
	files     metric.Int64Counter
	fileSizes metric.Int64Histogram
}

// The outcomes of an uploaded file. A rejected one has its error type instead.
const (
	outcomeAccepted  = "accepted"
	outcomeDuplicate = "duplicate"
)

func problemLabel(typ string) metric.MeasurementOption {
	return metric.WithAttributes(attribute.String("problem.type", strings.TrimPrefix(typ, "/problems/")))
}

func outcomeLabel(outcome string) metric.MeasurementOption {
	return metric.WithAttributes(attribute.String("outcome", outcome))
}

// newMetrics creates the instruments. The counters start at zero for every
// value of their labels, so that the first one counts as an increase.
// operations are the router patterns of the contract's operations, e.g.
// "GET /api/v1/prices".
func newMetrics(meter metric.Meter, operations iter.Seq[string]) (*metrics, error) {
	var m metrics
	var errs [5]error
	m.requests, errs[0] = meter.Float64Histogram("http.server.request.duration",
		metric.WithUnit("s"), metric.WithDescription("Duration of API requests."),
		// Requests for prices and routes count as slow after 2 seconds, so a
		// bucket has to end there. Uploads can take minutes.
		metric.WithExplicitBucketBoundaries(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60))
	m.failures, errs[1] = meter.Int64Counter("api.failures",
		metric.WithUnit("{request}"), metric.WithDescription("API requests answered with a 5xx, by operation."))
	m.problems, errs[2] = meter.Int64Counter("api.problems",
		metric.WithUnit("{request}"), metric.WithDescription("API requests answered with a problem, by its type."))
	m.files, errs[3] = meter.Int64Counter("upload.files",
		metric.WithUnit("{file}"), metric.WithDescription("Uploaded files, by what became of them."))
	m.fileSizes, errs[4] = meter.Int64Histogram("upload.file.size",
		metric.WithUnit("By"), metric.WithDescription("Size of the accepted files that aren't duplicates."),
		// A bucket ends at the default of UPLOAD_MAX_FILE_BYTES.
		metric.WithExplicitBucketBoundaries(250e3, 500e3, 1e6, 2.5e6, 5e6, 10e6, 25e6, 50e6, 100e6, 200e6, 500e6))
	if err := errors.Join(errs[:]...); err != nil {
		return nil, err
	}

	ctx := context.Background()
	for operation := range operations {
		method, route, _ := strings.Cut(operation, " ")
		m.failures.Add(ctx, 0, metric.WithAttributes(semconv.HTTPRequestMethodKey.String(method), semconv.HTTPRoute(route)))
	}
	for _, typ := range problemTypes {
		m.problems.Add(ctx, 0, problemLabel(typ))
	}
	for _, outcome := range []string{
		outcomeAccepted, outcomeDuplicate,
		string(api.UploadedFileErrorTypeUnsupportedMediaType), string(api.UploadedFileErrorTypeFileTooLarge),
		string(api.UploadedFileErrorTypeVideoTooLong), string(api.UploadedFileErrorTypeUnreadable),
	} {
		m.files.Add(ctx, 0, outcomeLabel(outcome))
	}
	return &m, nil
}

// measureRequests counts and times every request by its method, route pattern
// and status, and counts failures and the problems it was answered with.
func measureRequests(next http.Handler, m *metrics, routeOf func(*http.Request) string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &problemRecorder{statusRecorder: statusRecorder{ResponseWriter: w}}
		next.ServeHTTP(rec, r)
		took := time.Since(start)

		method, _ := methodOf(r)
		operation := []attribute.KeyValue{method}
		if route := routeOf(r); route != "" {
			operation = append(operation, semconv.HTTPRoute(route))
		}
		status := rec.statusSent()
		m.requests.Record(r.Context(), took.Seconds(),
			metric.WithAttributes(operation...), metric.WithAttributes(semconv.HTTPResponseStatusCode(status)))
		if status >= http.StatusInternalServerError {
			m.failures.Add(r.Context(), 1, metric.WithAttributes(operation...))
		}
		if typ := rec.problemType(); typ != "" {
			m.problems.Add(r.Context(), 1, problemLabel(typ))
		}
	})
}

// countFiles counts the files of an answered upload by what became of them.
func (m *metrics) countFiles(ctx context.Context, results []api.UploadedFile) {
	for _, r := range results {
		outcome := outcomeAccepted
		switch {
		case r.Error != nil:
			outcome = string(r.Error.Type)
		case r.Duplicate != nil && *r.Duplicate:
			outcome = outcomeDuplicate
		}
		m.files.Add(ctx, 1, outcomeLabel(outcome))
	}
}

// measureFile records the size of a file that was accepted as new.
func (m *metrics) measureFile(ctx context.Context, f observations.New) {
	m.fileSizes.Record(ctx, f.MediaSize, metric.WithAttributes(attribute.String("kind", f.Kind)))
}

// problemRecorder also remembers the body of a response that is a problem.
// The generated code and the handlers write problems in different places, but
// all of them pass through here.
type problemRecorder struct {
	statusRecorder
	isProblem bool
	problem   []byte
}

// WriteHeader decides whether it is one. A problem that is written after the
// start of another response, because that one couldn't be written to its end,
// reaches nobody and doesn't count.
func (p *problemRecorder) WriteHeader(status int) {
	if p.status == 0 {
		p.isProblem = p.Header().Get("Content-Type") == problemContentType
	}
	p.statusRecorder.WriteHeader(status)
}

func (p *problemRecorder) Write(b []byte) (int, error) {
	if p.isProblem {
		p.problem = append(p.problem, b...)
	}
	return p.statusRecorder.Write(b)
}

// problemType is the type of the problem that was written, or "".
func (p *problemRecorder) problemType() string {
	if p.problem == nil {
		return ""
	}
	var body struct{ Type string }
	if err := json.Unmarshal(p.problem, &body); err != nil {
		return ""
	}
	return body.Type
}
