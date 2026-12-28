package app_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"

	"uncharted-waters/server/internal/app"
	"uncharted-waters/server/internal/dbtest"
)

// A fixed 32-byte key, base64: only for tests.
const testMemberTokenKey = "dGVzdC1rZXktZm9yLW1lbWJlci10b2tlbnMtMzJieXQ="

// Password of the worker's database role in tests.
const testWorkerPassword = "test-worker-password"

// startTime is the harness clock's initial time: 12:34 UTC lies in the
// 11:00–14:00 price cycle of the default reset schedule.
var startTime = time.Date(2026, 11, 30, 12, 34, 0, 0, time.UTC)

// harness runs the whole server in-process against a throwaway database.
type harness struct {
	t        *testing.T
	handler  http.Handler
	logs     *syncBuffer
	spans    *tracetest.SpanRecorder // every span the server started
	metrics  *sdkmetric.ManualReader // reads the server's metrics
	dbURL    string
	mediaDir string
	clock    *testClock
	app      *app.App
	// cfg is the server's configuration, for the operator commands.
	cfg app.Config
	// alliances counts the alliances createAlliance made.
	alliances int
}

func newHarness(t *testing.T, env ...string) *harness {
	t.Helper()
	return startServer(t, dbtest.New(t), env...)
}

// startServer starts a server on the database at dbURL, which may already
// hold data from an earlier server. env holds extra environment variables as
// key, value pairs.
func startServer(t *testing.T, dbURL string, env ...string) *harness {
	t.Helper()
	cfg := testConfig(t, dbURL, env...)
	clock := &testClock{now: startTime}
	cfg.Now = clock.Now
	spans := tracetest.NewSpanRecorder()
	cfg.SpanProcessor = spans
	metrics := sdkmetric.NewManualReader()
	cfg.MetricReader = metrics
	logs := &syncBuffer{}
	logger := slog.New(slog.NewJSONHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	a, err := app.New(context.Background(), cfg, logger)
	if err != nil {
		t.Fatalf("starting the server: %v", err)
	}
	t.Cleanup(a.Close)
	return &harness{
		t: t, handler: a.Handler(), logs: logs, spans: spans, metrics: metrics, dbURL: dbURL, mediaDir: cfg.MediaDir,
		clock: clock, app: a, cfg: cfg,
	}
}

// testConfig is a test server's configuration, on the database at dbURL.
// env holds extra environment variables as key, value pairs.
func testConfig(t *testing.T, dbURL string, env ...string) app.Config {
	t.Helper()
	vars := map[string]string{
		"DATABASE_URL":       dbURL,
		"DOMAIN":             "uw.example",
		"MEMBER_TOKEN_KEY":   testMemberTokenKey,
		"MEDIA_DIR":          t.TempDir(),
		"WORKER_DB_PASSWORD": testWorkerPassword,
	}
	for i := 0; i+1 < len(env); i += 2 {
		vars[env[i]] = env[i+1]
	}
	cfg, err := app.LoadConfig(func(key string) string { return vars[key] })
	if err != nil {
		t.Fatalf("config: %v", err)
	}
	return cfg
}

// tryStart starts a server on a new database with the extra environment
// variables in env (key, value pairs), stops it again and returns the error
// starting it gave, if any.
func tryStart(t *testing.T, env ...string) error {
	t.Helper()
	a, err := app.New(context.Background(), testConfig(t, dbtest.New(t), env...), slog.New(slog.DiscardHandler))
	if err == nil {
		a.Close()
	}
	return err
}

// testClock is the server's clock in tests. It stands still until set, or
// moves on by tick each time it is read.
type testClock struct {
	mu   sync.Mutex
	now  time.Time
	tick time.Duration
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now
	c.now = c.now.Add(c.tick)
	return now
}

// AdvanceOnEveryRead makes every reading of the clock move it on by d; 0
// stops it again.
func (c *testClock) AdvanceOnEveryRead(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.tick = d
}

func (c *testClock) Set(t time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = t
}

// request describes one HTTP request to the server.
type request struct {
	method string
	path   string // below /api/v1, may carry a query
	body   any    // marshalled as JSON unless it is a string
	bearer string // Authorization: Bearer <bearer> when set
	header http.Header
	reader io.Reader // the body as is, instead of body
	// remoteAddr is the client's address (host:port); empty leaves
	// httptest's 192.0.2.1:1234.
	remoteAddr string
	// contentLength is the body's declared length; 0 leaves it to
	// httptest (-1, unknown, for a reader of another type than
	// bytes.Reader, bytes.Buffer or strings.Reader).
	contentLength int64
	// ctx is done when the client is gone; nil means that it stays.
	ctx context.Context
}

type response struct {
	status int
	header http.Header
	body   []byte
}

func (h *harness) do(r request) response {
	h.t.Helper()
	var body io.Reader
	switch b := r.body.(type) {
	case nil:
	case string:
		body = strings.NewReader(b)
	default:
		data, err := json.Marshal(b)
		if err != nil {
			h.t.Fatalf("marshalling request body: %v", err)
		}
		body = bytes.NewReader(data)
	}
	if r.reader != nil {
		body = r.reader
	}
	req := httptest.NewRequest(r.method, "/api/v1"+r.path, body)
	if r.ctx != nil {
		req = req.WithContext(r.ctx)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if r.contentLength != 0 {
		req.ContentLength = r.contentLength
	}
	for k, v := range r.header {
		req.Header[k] = v
	}
	if r.bearer != "" {
		req.Header.Set("Authorization", "Bearer "+r.bearer)
	}
	if r.remoteAddr != "" {
		req.RemoteAddr = r.remoteAddr
	}
	rec := httptest.NewRecorder()
	h.handler.ServeHTTP(rec, req)
	return response{status: rec.Code, header: rec.Header(), body: rec.Body.Bytes()}
}

// json decodes the response body into v.
func (r response) json(t *testing.T, v any) {
	t.Helper()
	if err := json.Unmarshal(r.body, v); err != nil {
		t.Fatalf("decoding response %s: %v", r.body, err)
	}
}

// problem is an RFC 9457 problem details body.
type problem struct {
	Type   string `json:"type"`
	Title  string `json:"title"`
	Status int    `json:"status"`
	Detail string `json:"detail"`
	Errors []struct {
		Pointer string `json:"pointer"`
		Detail  string `json:"detail"`
	} `json:"errors"`
}

// wantProblem checks that r is a problem+json response with the given status
// and returns the problem.
func wantProblem(t *testing.T, r response, status int) problem {
	t.Helper()
	if r.status != status {
		t.Fatalf("status = %d, want %d; body %s", r.status, status, r.body)
	}
	if ct := r.header.Get("Content-Type"); ct != "application/problem+json" {
		t.Errorf("Content-Type = %q, want application/problem+json", ct)
	}
	var p problem
	r.json(t, &p)
	if p.Status != status || p.Type == "" || p.Title == "" {
		t.Errorf("problem = %+v, want status %d with type and title", p, status)
	}
	return p
}

// createdAlliance is the response of POST /alliances.
type createdAlliance struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CreatedAt string `json:"created_at"`
	MemberURL string `json:"member_url"`
	AdminURL  string `json:"admin_url"`
}

// memberToken and adminToken are the tokens in the links' fragments.
func (a createdAlliance) memberToken() string { return fragment(a.MemberURL) }
func (a createdAlliance) adminToken() string  { return fragment(a.AdminURL) }

func fragment(link string) string {
	_, f, _ := strings.Cut(link, "#")
	return f
}

// createAlliance creates an alliance and fails the test unless that works.
// Each call comes from another client address, so that setting up many
// alliances doesn't run into the creation rate limit.
func (h *harness) createAlliance(name string) createdAlliance {
	h.t.Helper()
	h.alliances++
	client := fmt.Sprintf("198.18.%d.%d:40000", h.alliances/256, h.alliances%256)
	r := h.do(request{method: "POST", path: "/alliances", body: map[string]string{"name": name}, remoteAddr: client})
	if r.status != http.StatusCreated {
		h.t.Fatalf("creating alliance: status %d, body %s", r.status, r.body)
	}
	var a createdAlliance
	r.json(h.t, &a)
	return a
}

// syncBuffer is a bytes.Buffer safe for concurrent log writes.
type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

// dumpDatabase returns every row of every table in the public schema as
// text, for checks that something is never stored.
func (h *harness) dumpDatabase() string {
	h.t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, h.dbURL)
	if err != nil {
		h.t.Fatalf("connecting to the test database: %v", err)
	}
	defer conn.Close(ctx)
	tables, err := pgx.CollectRows(mustQuery(h.t, conn,
		"SELECT quote_ident(tablename) FROM pg_tables WHERE schemaname = 'public'"), pgx.RowTo[string])
	if err != nil {
		h.t.Fatalf("listing tables: %v", err)
	}
	var dump strings.Builder
	for _, table := range tables {
		rows, err := pgx.CollectRows(mustQuery(h.t, conn,
			"SELECT row_to_json(t)::text FROM "+table+" t"), pgx.RowTo[string])
		if err != nil {
			h.t.Fatalf("dumping %s: %v", table, err)
		}
		for _, row := range rows {
			dump.WriteString(table + " " + row + "\n")
		}
	}
	return dump.String()
}

func mustQuery(t *testing.T, conn *pgx.Conn, sql string) pgx.Rows {
	t.Helper()
	rows, err := conn.Query(context.Background(), sql)
	if err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	return rows
}
