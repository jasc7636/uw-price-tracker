package app_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace"
)

// requestTrace is the trace of one request: the request's own span and those
// of its database queries.
type requestTrace struct {
	request sdktrace.ReadOnlySpan
	queries []sdktrace.ReadOnlySpan
}

// traces returns the traces of all requests that have ended since the last
// reset of h.spans. It fails the test when a span belongs to no request, or a
// request has more than one trace.
func (h *harness) traces() []requestTrace {
	h.t.Helper()
	var traces []requestTrace
	index := map[trace.SpanID]int{}
	ended := h.spans.Ended()
	for _, span := range ended {
		if !span.Parent().IsValid() {
			index[span.SpanContext().SpanID()] = len(traces)
			traces = append(traces, requestTrace{request: span})
		}
	}
	for _, span := range ended {
		if !span.Parent().IsValid() {
			continue
		}
		i, ok := index[span.Parent().SpanID()]
		if !ok || span.SpanContext().TraceID() != traces[i].request.SpanContext().TraceID() {
			h.t.Fatalf("span %q isn't a child of a request's span", span.Name())
		}
		traces[i].queries = append(traces[i].queries, span)
	}
	return traces
}

// traceOf sends r and returns its trace.
func (h *harness) traceOf(r request) (requestTrace, response) {
	h.t.Helper()
	h.spans.Reset()
	answer := h.do(r)
	traces := h.traces()
	if len(traces) != 1 {
		h.t.Fatalf("%s %s gave %d traces, want 1", r.method, r.path, len(traces))
	}
	return traces[0], answer
}

// attr is a span's attribute as text, empty when it has none of that name.
func attr(span sdktrace.ReadOnlySpan, key string) string {
	for _, kv := range span.Attributes() {
		if kv.Key == attribute.Key(key) {
			return kv.Value.String()
		}
	}
	return ""
}

func TestARequestIsATraceWithItsDatabaseQueries(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("shot.png"))

	got, r := h.traceOf(request{method: "GET", path: "/observations/" + id, bearer: a.memberToken()})

	if r.status != http.StatusOK {
		t.Fatalf("status = %d, body %s", r.status, r.body)
	}
	const route = "/api/v1/observations/{oid}"
	if name := got.request.Name(); name != "GET "+route {
		t.Errorf("the trace is named %q, want method and route pattern", name)
	}
	for key, want := range map[string]string{
		"http.request.method": "GET", "http.route": route, "http.response.status_code": "200",
	} {
		if v := attr(got.request, key); v != want {
			t.Errorf("%s = %q, want %q", key, v, want)
		}
	}
	var statements []string
	for _, q := range got.queries {
		if q.Name() != "SELECT" && q.Name() != "WITH" {
			t.Errorf("a query's span is named %q, want the statement's first word", q.Name())
		}
		statements = append(statements, attr(q, "db.query.text"))
	}
	sql := strings.Join(statements, "\n")
	for _, want := range []string{"FROM alliances WHERE member_token_hash = $1", "FROM observations", "FROM readings"} {
		if !strings.Contains(sql, want) {
			t.Errorf("no query's text has %q:\n%s", want, sql)
		}
	}
}

func TestOnlyAPIRequestsAreTraced(t *testing.T) {
	h := newWebHarness(t)
	h.spans.Reset()

	h.fetch("GET", "/healthz", nil)
	h.fetch("GET", "/", nil)
	h.fetch("GET", "/assets/missing.js", nil)
	if err := h.app.CleanUpMedia(context.Background()); err != nil {
		t.Fatal(err)
	}

	for _, span := range h.spans.Started() {
		t.Errorf("there is a span %q", span.Name())
	}
}

// What the client made up must not end up in the name.
func TestARequestThatMatchesNoOperationIsATraceWithoutARoute(t *testing.T) {
	h := newHarness(t)
	for _, c := range []struct{ method, path, name string }{
		{"GET", "/nothing-here", "GET"},
		{"PUT", "/prices", "PUT"},
		{"MADEUP", "/prices", "HTTP"},
	} {
		got, _ := h.traceOf(request{method: c.method, path: c.path})
		if name := got.request.Name(); name != c.name {
			t.Errorf("%s %s: the trace is named %q, want %q", c.method, c.path, name, c.name)
		}
		if spans := dumpSpans(t, got); strings.Contains(spans, "nothing-here") || strings.Contains(spans, "MADEUP") {
			t.Errorf("%s %s: the trace has what the client made up: %s", c.method, c.path, spans)
		}
	}
}

func TestATraceHeaderOfTheClientIsIgnored(t *testing.T) {
	h := newHarness(t)
	const traceID, spanID = "4bf92f3577b34da6a3ce929d0e0e4736", "00f067aa0ba902b7"

	got, _ := h.traceOf(request{method: "GET", path: "/prices", header: http.Header{
		"Traceparent": {"00-" + traceID + "-" + spanID + "-01"},
		"Tracestate":  {"vendor=value"},
		"Baggage":     {"key=value"},
	}})

	if got.request.Parent().IsValid() || got.request.SpanContext().TraceID().String() == traceID {
		t.Error("the request joined the client's trace")
	}
	if state := got.request.SpanContext().TraceState().String(); state != "" {
		t.Errorf("the trace has the client's state %q", state)
	}
}

func TestOnlyRequestsThatFailWithA5xxAreErrors(t *testing.T) {
	h := newHarness(t)
	member := h.createAlliance("Northern Traders").memberToken()

	refused, r := h.traceOf(request{method: "GET", path: "/prices", bearer: "uwm_unknown"})
	if r.status != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", r.status)
	}
	for _, span := range append(refused.queries, refused.request) {
		if span.Status().Code != codes.Unset {
			t.Errorf("a refused request has the span %q with status %v", span.Name(), span.Status())
		}
	}

	h.breakReadings()
	failed, r := h.traceOf(request{method: "GET", path: "/prices", bearer: member})
	if r.status != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", r.status)
	}
	if failed.request.Status().Code != codes.Error || attr(failed.request, "http.response.status_code") != "500" {
		t.Errorf("the failed request's span has status %v", failed.request.Status())
	}
	query := failed.queries[len(failed.queries)-1]
	if query.Status().Code != codes.Error || attr(query, "db.response.status_code") != "42P01" {
		t.Errorf("the failed query's span has status %v, attributes %v", query.Status(), query.Attributes())
	}
	// Postgres's messages can quote values.
	if spans := dumpSpans(t, failed); strings.Contains(spans, "does not exist") {
		t.Errorf("the trace has Postgres's message: %s", spans)
	}
}

// breakReadings makes every query of the readings fail.
func (h *harness) breakReadings() {
	h.t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, h.dbURL)
	if err != nil {
		h.t.Fatalf("connecting to the test database: %v", err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, "ALTER TABLE readings RENAME TO gone"); err != nil {
		h.t.Fatalf("renaming the table: %v", err)
	}
}

// dumpSpans returns everything the traces' spans hold as text.
func dumpSpans(t *testing.T, traces ...requestTrace) string {
	t.Helper()
	var spans []sdktrace.ReadOnlySpan
	for _, tr := range traces {
		spans = append(append(spans, tr.request), tr.queries...)
	}
	dump, err := json.Marshal(tracetest.SpanStubsFromReadOnlySpans(spans))
	if err != nil {
		t.Fatal(err)
	}
	return string(dump)
}

// logLine is one line of the server's log.
type logLine struct {
	Msg     string  `json:"msg"`
	Route   *string `json:"route"`
	TraceID string  `json:"trace_id"`
	SpanID  string  `json:"span_id"`
}

// logLines returns the lines the server has logged since from, an earlier
// length of its log.
func (h *harness) logLines(from int) []logLine {
	h.t.Helper()
	var lines []logLine
	for text := range strings.Lines(h.logs.String()[from:]) {
		var line logLine
		if err := json.Unmarshal([]byte(text), &line); err != nil {
			h.t.Fatalf("log line is not JSON: %s", text)
		}
		lines = append(lines, line)
	}
	return lines
}

func TestEveryLogLineOfARequestHasItsTraceID(t *testing.T) {
	h := newHarness(t)
	member := h.createAlliance("Northern Traders").memberToken()
	h.breakReadings()
	before := len(h.logs.String())

	got, _ := h.traceOf(request{method: "GET", path: "/prices", bearer: member})

	var messages []string
	for _, line := range h.logLines(before) {
		messages = append(messages, line.Msg)
		span := got.request.SpanContext()
		if line.TraceID != span.TraceID().String() || line.SpanID != span.SpanID().String() {
			t.Errorf("the line %q has trace %q and span %q, want %s and %s",
				line.Msg, line.TraceID, line.SpanID, span.TraceID(), span.SpanID())
		}
		if line.Msg == "request" && (line.Route == nil || *line.Route != "/api/v1/prices") {
			t.Errorf("the access log line's route is %v, want /api/v1/prices", line.Route)
		}
	}
	if got := strings.Join(messages, ", "); got != "request failed, request" {
		t.Errorf("the request logged %q", got)
	}
}

func TestTelemetryHasNoPersonalData(t *testing.T) {
	h := newHarness(t)
	const alliance, file, city = "Secret Society", "my-phone.png", "Lisboa"
	a := h.createAlliance(alliance)
	uploaded := h.upload(a.memberToken(), pngFile(file))
	var upload uploadResult
	uploaded.json(t, &upload)
	if upload.EditToken == nil {
		t.Fatalf("no edit token: %s", uploaded.body)
	}
	edit, id := *upload.EditToken, upload.Observations[0].ID

	const address, forwarded, browser = "10.77.88.99", "203.0.113.77", "DistinctiveBrowser/1.0"
	requests := append(requestsWithTokens(a.adminToken(), a.memberToken()),
		request{method: "GET", path: "/observations/" + id + "/media?token=" + a.memberToken()},
		request{method: "GET", path: "/observations?city=" + city, bearer: a.memberToken()},
		request{method: "DELETE", path: "/observations/" + id, bearer: edit},
	)
	for _, r := range requests {
		r.remoteAddr = address + ":4711"
		r.header = http.Header{
			"User-Agent":      {browser},
			"X-Forwarded-For": {forwarded},
			"Referer":         {"https://uw.example/?token=" + a.memberToken()},
		}
		h.do(r)
	}

	traces := h.traces()
	if want := len(requests) + 2; len(traces) != want {
		t.Errorf("%d traces, want %d", len(traces), want)
	}
	metrics := h.dumpMetrics()
	if !strings.Contains(metrics, "/api/v1/observations/{oid}/media") {
		t.Errorf("the metrics lack the requests: %s", metrics)
	}
	for name, text := range map[string]string{
		"log": h.logs.String(), "traces": dumpSpans(t, traces...), "metrics": metrics,
	} {
		for what, value := range map[string]string{
			"the admin token": a.adminToken()[4:], "the member token": a.memberToken()[4:],
			"the edit token": edit[4:], "an unknown token": madeUpToken[4:],
			"the client's address": address, "the forwarded address": forwarded, "the browser": browser,
			"the alliance's name": alliance, "the file's name": file,
		} {
			if strings.Contains(text, value) {
				t.Errorf("the %s: found %s", name, what)
			}
		}
	}
	// The log may have the path and the query without its token, but the
	// traces and metrics have neither, and no query's arguments.
	for name, text := range map[string]string{"traces": dumpSpans(t, traces...), "metrics": metrics} {
		for _, value := range []string{id, a.ID, city, "format=json"} {
			if strings.Contains(text, value) {
				t.Errorf("the %s have %q", name, value)
			}
		}
	}
}
