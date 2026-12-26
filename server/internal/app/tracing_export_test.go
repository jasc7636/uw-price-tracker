package app_test

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"uncharted-waters/server/internal/app"
	"uncharted-waters/server/internal/dbtest"
)

// collectorSetting is the environment variable with the collector's address.
const collectorSetting = "OTEL_EXPORTER_OTLP_ENDPOINT"

// Starts the lines about failed exports, of traces and of metrics.
const sendingFailed = "sending "

// The collector gets the spans and metrics at the latest when the server stops.
func TestTracesAndMetricsAreSentToTheCollector(t *testing.T) {
	received := make(chan string, 100)
	collector := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		received <- r.Method + " " + r.URL.Path + "\n" + string(body)
	}))
	defer collector.Close()
	h := newHarness(t, collectorSetting, collector.URL)
	h.createAlliance("Northern Traders")

	h.app.Close()

	close(received)
	got := map[string]string{}
	for message := range received {
		target, body, _ := strings.Cut(message, "\n")
		got[target] += body
	}
	for target, wanted := range map[string][]string{
		"POST /v1/traces":  {"service.name", "server", "POST /api/v1/alliances", "INSERT INTO alliances"},
		"POST /v1/metrics": {"service.name", "server", "http.server.request.duration", "/api/v1/alliances"},
	} {
		for _, want := range wanted {
			if !strings.Contains(got[target], want) {
				t.Errorf("%s didn't get %q", target, want)
			}
		}
	}
	if len(got) != 2 {
		t.Errorf("the collector got requests to %v", slices.Collect(maps.Keys(got)))
	}
	if logs := h.logs.String(); strings.Contains(logs, sendingFailed) {
		t.Errorf("sending failed: %s", logs)
	}
}

func TestFailedExportsAreLoggedOnceAMinute(t *testing.T) {
	t.Setenv("OTEL_BSP_SCHEDULE_DELAY", "20") // milliseconds, instead of 5 seconds
	attempts := make(chan struct{}, 100)
	collector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
		attempts <- struct{}{}
	}))
	defer collector.Close()
	h := newHarness(t, collectorSetting, collector.URL)
	failToSend := func(times int) {
		t.Helper()
		for range times {
			h.do(request{method: "GET", path: "/prices"})
			select {
			case <-attempts:
			case <-time.After(10 * time.Second):
				t.Fatal("the server didn't try to send its traces")
			}
		}
	}
	failures := func() int { return strings.Count(h.logs.String(), sendingFailed) }

	failToSend(4)
	// By the fourth attempt, the first three have been dealt with.
	if n := failures(); n != 1 {
		t.Errorf("%d lines about failed exports within a minute, want 1:\n%s", n, h.logs.String())
	}

	h.clock.Set(startTime.Add(61 * time.Second))
	failToSend(2)
	if n := failures(); n != 2 {
		t.Errorf("%d lines about failed exports after a minute, want 2:\n%s", n, h.logs.String())
	}
}

func TestTracesAndMetricsShareTheLimitOfOneLogLine(t *testing.T) {
	t.Setenv("OTEL_BSP_SCHEDULE_DELAY", "20")     // milliseconds, instead of 5 seconds
	t.Setenv("OTEL_METRIC_EXPORT_INTERVAL", "20") // instead of a minute
	attempts := make(chan string, 10_000)
	collector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
		attempts <- r.URL.Path
	}))
	defer collector.Close()
	h := newHarness(t, collectorSetting, collector.URL)

	timeout := time.After(10 * time.Second)
	for seen := map[string]int{}; seen["/v1/traces"] < 3 || seen["/v1/metrics"] < 3; {
		h.do(request{method: "GET", path: "/prices"})
		select {
		case path := <-attempts:
			seen[path]++
		case <-timeout:
			t.Fatalf("the server tried to send only %v", seen)
		}
	}

	// By the third attempt of each, two have been dealt with.
	if n := strings.Count(h.logs.String(), sendingFailed); n != 1 {
		t.Errorf("%d lines about failed exports within a minute, want 1:\n%s", n, h.logs.String())
	}
}

func TestACollectorThatCannotBeReachedDelaysNothing(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	refusing := "http://" + listener.Addr().String()
	listener.Close()
	release := make(chan struct{})
	hanging := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release }))
	defer hanging.Close()
	defer close(release)

	for name, address := range map[string]string{"refuses connections": refusing, "hangs": hanging.URL} {
		t.Run(name, func(t *testing.T) {
			// So small that the spans of the requests below don't fit in.
			t.Setenv("OTEL_BSP_MAX_QUEUE_SIZE", "10")
			h := newHarness(t, collectorSetting, address)
			member := h.createAlliance("Northern Traders").memberToken()

			for range 50 {
				start := time.Now()
				r := h.do(request{method: "GET", path: "/prices", bearer: member})
				if took := time.Since(start); r.status != http.StatusOK || took > time.Second {
					t.Fatalf("the request answered %d after %v", r.status, took)
				}
			}
			start := time.Now()
			h.app.Close()
			if took := time.Since(start); took > 5*time.Second {
				t.Errorf("shutting down took %v, want a few seconds at most", took)
			}
		})
	}
}

func TestWithoutACollectorNothingIsTraced(t *testing.T) {
	var logs syncBuffer
	a, err := app.New(context.Background(), testConfig(t, dbtest.New(t)), slog.New(slog.NewJSONHandler(&logs, nil)))
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()

	rec := httptest.NewRecorder()
	a.Handler().ServeHTTP(rec, httptest.NewRequest("POST", "/api/v1/alliances", bytes.NewReader([]byte(`{"name":"Northern Traders"}`))))

	if !strings.Contains(logs.String(), `"route":"/api/v1/alliances"`) || strings.Contains(logs.String(), "trace_id") {
		t.Errorf("the log isn't that of a request without a trace: %s", logs.String())
	}
}

func TestTheCollectorsAddressMustBeAURL(t *testing.T) {
	for _, address := range []string{"alloy:4318", "alloy", "ftp://alloy:4318", "http://"} {
		vars := map[string]string{collectorSetting: address}
		if _, err := app.LoadConfig(func(name string) string { return vars[name] }); err == nil ||
			!strings.Contains(err.Error(), collectorSetting) {
			t.Errorf("%q: the error is %v, want one about %s", address, err, collectorSetting)
		}
	}
}
