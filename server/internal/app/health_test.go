package app_test

import (
	"context"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"uncharted-waters/server/internal/dbtest"
)

// wantHealth checks the whole answer of GET /healthz: its status, its body to
// the letter, so that it says nothing else, and that it is never cached.
func (h *harness) wantHealth(status int, body string) {
	h.t.Helper()
	r := h.fetch("GET", "/healthz", nil)
	if r.status != status || string(r.body) != body+"\n" {
		h.t.Errorf("GET /healthz: status %d, body %q; want %d with %s", r.status, r.body, status, body)
	}
	if ct := r.header.Get("Content-Type"); ct != "application/json" {
		h.t.Errorf("Content-Type = %q, want application/json", ct)
	}
	if cc := r.header.Get("Cache-Control"); cc != "no-store" {
		h.t.Errorf("Cache-Control = %q, want no-store", cc)
	}
}

const (
	allOK       = `{"database":"ok","workers":"ok"}`
	workersDown = `{"database":"ok","workers":"down"}`
)

func TestHealthWorkersAreDownWhenNoneWasEverSeen(t *testing.T) {
	h := newWebHarness(t)
	h.wantHealth(http.StatusOK, workersDown)
}

func TestHealthIsOKAfterAClaim(t *testing.T) {
	for name, withJob := range map[string]bool{"that found a job": true, "that found none": false} {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t)
			if withJob {
				a := h.createAlliance("Northern Traders")
				h.uploadOne(a.memberToken(), pngFile("shot.png"))
			}
			w := h.worker()
			h.clock.Set(time.Now())
			h.wantHealth(http.StatusOK, workersDown)

			if _, ok := w.claim(); ok != withJob {
				t.Fatalf("claim_job found a job: %v, want %v", ok, withJob)
			}

			h.wantHealth(http.StatusOK, allOK)
		})
	}
}

// The edges have 10 seconds to spare: the claim is recorded by the database's
// clock.
func TestHealthWorkersAreDownAfterTwoMinutesWithoutContact(t *testing.T) {
	h := newHarness(t)
	w := h.worker()
	seen := time.Now()
	w.claim()

	h.clock.Set(seen.Add(110 * time.Second))
	h.wantHealth(http.StatusOK, allOK)
	h.clock.Set(seen.Add(130 * time.Second))
	h.wantHealth(http.StatusOK, workersDown)
}

// A worker busy with one long job doesn't claim, but extends its lease.
func TestHealthIsOKAfterAnExtension(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	h.uploadOne(a.memberToken(), pngFile("shot.png"))
	w := h.worker()
	job := w.mustClaim()
	h.workersLastSeen(time.Now().Add(-time.Hour))
	h.clock.Set(time.Now())
	h.wantHealth(http.StatusOK, workersDown)

	if !w.extend(job, time.Hour) {
		t.Fatal("extend_job returned false for the claimed job")
	}

	h.wantHealth(http.StatusOK, allOK)
}

// workersLastSeen makes every worker's last contact the one at seen. The
// queue functions go by the database's clock, which tests can't set.
func (h *harness) workersLastSeen(seen time.Time) {
	h.t.Helper()
	conn, err := pgx.Connect(context.Background(), h.dbURL)
	if err != nil {
		h.t.Fatalf("connecting to the test database: %v", err)
	}
	defer conn.Close(context.Background())
	if _, err := conn.Exec(context.Background(), "UPDATE workers SET last_seen_at = $1", seen); err != nil {
		h.t.Fatalf("setting the workers' last contact: %v", err)
	}
}

func TestWorkersNotSeenForADayAreForgotten(t *testing.T) {
	h := newHarness(t)
	old, current := h.worker(), h.worker()
	old.id, current.id = "old-worker", "current-worker"

	old.claim()
	h.workersLastSeen(time.Now().Add(-23 * time.Hour))
	current.claim()
	if dump := h.dumpDatabase(); !strings.Contains(dump, "old-worker") {
		t.Error("a worker seen 23 hours ago is forgotten")
	}

	h.workersLastSeen(time.Now().Add(-25 * time.Hour))
	current.claim()
	dump := h.dumpDatabase()
	if strings.Contains(dump, "old-worker") {
		t.Error("a worker last seen 25 hours ago is still recorded")
	}
	if !strings.Contains(dump, "current-worker") {
		t.Error("the worker that just claimed isn't recorded")
	}
}

func TestHealthAnswersOnlyGetAndHead(t *testing.T) {
	h := newWebHarness(t)
	if r := h.fetch("HEAD", "/healthz", nil); r.status != http.StatusOK {
		t.Errorf("HEAD: status = %d, want 200", r.status)
	}
	r := h.fetch("POST", "/healthz", nil)
	if r.status != http.StatusMethodNotAllowed || r.header.Get("Allow") != "GET, HEAD" {
		t.Errorf("POST: status = %d, Allow = %q; want 405 with GET, HEAD", r.status, r.header.Get("Allow"))
	}
}

const databaseDown = `{"database":"down","workers":"unknown"}`

func TestHealthIs503WithoutADatabase(t *testing.T) {
	proxy := newDatabaseProxy(t, dbtest.New(t))
	h := startServer(t, proxy.url, "WEB_DIR", writeWebApp(t))
	h.wantHealth(http.StatusOK, workersDown)

	proxy.stop()

	h.wantHealth(http.StatusServiceUnavailable, databaseDown)
	if logs := h.logs.String(); !strings.Contains(logs, "health check failed") {
		t.Errorf("the log doesn't say why the check failed: %s", logs)
	}
}

func TestHealthIs503WhenTheDatabaseDoesNotAnswerWithin2Seconds(t *testing.T) {
	proxy := newDatabaseProxy(t, dbtest.New(t))
	h := startServer(t, proxy.url)
	t.Cleanup(proxy.stop) // before the server's cleanup, which would wait for the hanging connection
	h.wantHealth(http.StatusOK, workersDown)

	proxy.hang()

	start := time.Now()
	h.wantHealth(http.StatusServiceUnavailable, databaseDown)
	if took := time.Since(start); took < 1900*time.Millisecond || took > 5*time.Second {
		t.Errorf("the answer took %v, want about 2 s", took)
	}
}

// databaseProxy passes connections on to the test database until it is
// stopped or hangs.
type databaseProxy struct {
	url      string // the database's URL, through the proxy
	listener net.Listener
	mu       sync.Mutex
	conns    []net.Conn
	hanging  atomic.Bool
}

func newDatabaseProxy(t *testing.T, dbURL string) *databaseProxy {
	t.Helper()
	u, err := url.Parse(dbURL)
	if err != nil {
		t.Fatal(err)
	}
	target := u.Host
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	u.Host = listener.Addr().String()
	p := &databaseProxy{url: u.String(), listener: listener}
	t.Cleanup(p.stop)
	go func() {
		for {
			client, err := listener.Accept()
			if err != nil {
				return
			}
			p.keep(client)
			database, err := net.Dial("tcp", target)
			if err != nil {
				client.Close()
				continue
			}
			p.keep(database)
			go p.pass(client, database)
			go p.pass(database, client)
		}
	}()
	return p
}

// pass copies from src to dst, and drops everything while the proxy hangs.
func (p *databaseProxy) pass(src, dst net.Conn) {
	defer dst.Close()
	buf := make([]byte, 32*1024)
	for {
		n, err := src.Read(buf)
		if err != nil {
			return
		}
		if p.hanging.Load() {
			continue
		}
		if _, err := dst.Write(buf[:n]); err != nil {
			return
		}
	}
}

func (p *databaseProxy) keep(c net.Conn) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.conns = append(p.conns, c)
}

// hang keeps the connections open, but nothing gets through any more.
func (p *databaseProxy) hang() { p.hanging.Store(true) }

// stop breaks every connection and refuses new ones.
func (p *databaseProxy) stop() {
	p.listener.Close()
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, c := range p.conns {
		c.Close()
	}
}
