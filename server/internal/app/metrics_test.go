package app_test

import (
	"context"
	"encoding/json"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

// labels are the attributes of one value of a metric.
type labels map[string]string

// measurement is one value of a metric: a number, or how many values a
// histogram has counted.
type measurement struct {
	labels labels
	value  float64
	// sum and bounds are only those of a histogram.
	sum    float64
	bounds []float64
}

// collect returns what the server would send to the collector now.
func (h *harness) collect() metricdata.ResourceMetrics {
	h.t.Helper()
	var collected metricdata.ResourceMetrics
	if err := h.metrics.Collect(context.Background(), &collected); err != nil {
		h.t.Fatalf("collecting the metrics: %v", err)
	}
	return collected
}

// measurements returns every metric with its values, by name.
func (h *harness) measurements() map[string][]measurement {
	h.t.Helper()
	all := map[string][]measurement{}
	for _, scope := range h.collect().ScopeMetrics {
		for _, m := range scope.Metrics {
			values := []measurement{}
			switch data := m.Data.(type) {
			case metricdata.Sum[int64]:
				values = numbers(data.DataPoints)
			case metricdata.Sum[float64]:
				values = numbers(data.DataPoints)
			case metricdata.Gauge[int64]:
				values = numbers(data.DataPoints)
			case metricdata.Gauge[float64]:
				values = numbers(data.DataPoints)
			case metricdata.Histogram[int64]:
				values = histograms(data.DataPoints)
			case metricdata.Histogram[float64]:
				values = histograms(data.DataPoints)
			default:
				h.t.Fatalf("%s has data of type %T", m.Name, m.Data)
			}
			all[m.Name] = values
		}
	}
	return all
}

// dumpMetrics returns everything that would be sent to the collector as text.
func (h *harness) dumpMetrics() string {
	h.t.Helper()
	dump, err := json.Marshal(h.collect())
	if err != nil {
		h.t.Fatal(err)
	}
	return string(dump)
}

func numbers[N int64 | float64](points []metricdata.DataPoint[N]) []measurement {
	var values []measurement
	for _, p := range points {
		values = append(values, measurement{labels: labelsOf(p.Attributes), value: float64(p.Value)})
	}
	return values
}

func histograms[N int64 | float64](points []metricdata.HistogramDataPoint[N]) []measurement {
	var values []measurement
	for _, p := range points {
		values = append(values, measurement{
			labels: labelsOf(p.Attributes), value: float64(p.Count), sum: float64(p.Sum), bounds: p.Bounds,
		})
	}
	return values
}

func labelsOf(set attribute.Set) labels {
	l := labels{}
	for _, kv := range set.ToSlice() {
		l[string(kv.Key)] = kv.Value.String()
	}
	return l
}

// find returns the value with exactly these labels.
func find(values []measurement, l labels) (measurement, bool) {
	i := slices.IndexFunc(values, func(m measurement) bool { return maps.Equal(m.labels, l) })
	if i < 0 {
		return measurement{}, false
	}
	return values[i], true
}

const requestDuration = "http.server.request.duration"

func operation(method, route, status string) labels {
	return labels{"http.request.method": method, "http.route": "/api/v1" + route, "http.response.status_code": status}
}

func TestRequestsAreCountedAndTimedByOperationAndStatus(t *testing.T) {
	h := newHarness(t)
	member := h.createAlliance("Northern Traders").memberToken()
	h.do(request{method: "GET", path: "/prices", bearer: member})
	h.do(request{method: "GET", path: "/prices?format=csv", bearer: member})
	h.do(request{method: "GET", path: "/prices", bearer: "uwm_unknown"})
	h.do(request{method: "GET", path: "/observations/01JE5Q8M3XK2T4V7W9Y0Z1A2B3", bearer: member})
	h.breakReadings()
	h.do(request{method: "GET", path: "/prices", bearer: member})

	got := h.measurements()[requestDuration]

	for _, want := range []struct {
		labels labels
		count  float64
	}{
		{operation("POST", "/alliances", "201"), 1},
		{operation("GET", "/prices", "200"), 2},
		{operation("GET", "/prices", "401"), 1},
		{operation("GET", "/prices", "500"), 1},
		{operation("GET", "/observations/{oid}", "404"), 1},
	} {
		m, ok := find(got, want.labels)
		if !ok || m.value != want.count {
			t.Errorf("%v was counted %v times, want %v", want.labels, m.value, want.count)
		}
		// Requests for prices and routes that take longer count as slow.
		if !slices.Contains(m.bounds, 2) {
			t.Errorf("%v has no bucket that ends at 2 seconds: %v", want.labels, m.bounds)
		}
	}
	if len(got) != 5 {
		t.Errorf("%d combinations of labels, want 5: %v", len(got), got)
	}
}

// slowReader is a body whose first byte takes a while to arrive.
type slowReader struct {
	io.Reader
	wait time.Duration
}

func (s *slowReader) Read(p []byte) (int, error) {
	time.Sleep(s.wait)
	s.wait = 0
	return s.Reader.Read(p)
}

func TestARequestsDurationIsInSeconds(t *testing.T) {
	h := newHarness(t)

	h.do(request{method: "POST", path: "/alliances",
		reader: &slowReader{strings.NewReader(`{"name":"Northern Traders"}`), 50 * time.Millisecond}})

	m, _ := find(h.measurements()[requestDuration], operation("POST", "/alliances", "201"))
	if m.sum < 0.05 || m.sum > 10 {
		t.Errorf("a request of a little over 0.05 seconds took %v", m.sum)
	}
}

// What the client made up must not end up in a label.
func TestRequestsThatMatchNoOperationAreCountedWithoutARoute(t *testing.T) {
	h := newHarness(t)
	h.do(request{method: "GET", path: "/nothing-here"})
	h.do(request{method: "GET", path: "/nothing-there"})
	h.do(request{method: "MADEUP", path: "/prices"})

	got := h.measurements()[requestDuration]

	for _, want := range []struct {
		method, status string
		count          float64
	}{{"GET", "404", 2}, {"_OTHER", "405", 1}} {
		l := labels{"http.request.method": want.method, "http.response.status_code": want.status}
		if m, _ := find(got, l); m.value != want.count {
			t.Errorf("%v was counted %v times, want %v", l, m.value, want.count)
		}
	}
	if len(got) != 2 {
		t.Errorf("%d combinations of labels, want 2: %v", len(got), got)
	}
}

func TestOnlyAPIRequestsAreCounted(t *testing.T) {
	h := newWebHarness(t)
	h.fetch("GET", "/healthz", nil)
	h.fetch("GET", "/", nil)
	h.fetch("GET", "/assets/missing.js", nil)

	if got := h.measurements()[requestDuration]; len(got) != 0 {
		t.Errorf("counted %v", got)
	}
}

const problemsAnswered = "api.problems"

func TestProblemsAreCountedByType(t *testing.T) {
	h := newHarness(t, "QUEUE_MAX_PER_ALLIANCE", "1", "ALLIANCE_CREATE_MAX_PER_HOUR", "1")

	// From the start, so that the first one counts as an increase.
	atStart := h.measurements()[problemsAnswered]
	for _, typ := range []string{
		"bad-request", "unauthorized", "forbidden", "not-found", "method-not-allowed", "validation", "conflict",
		"unsupported-media-type", "payload-too-large", "queue-full", "range-not-satisfiable", "precondition-failed",
		"too-many-requests", "internal",
	} {
		if m, ok := find(atStart, labels{"problem.type": typ}); !ok || m.value != 0 {
			t.Errorf("%s starts at %v (there: %v), want 0", typ, m.value, ok)
		}
	}

	member := h.createAlliance("Northern Traders").memberToken()
	h.uploadOne(member, pngFile("shot.png"))
	wantQueueFull(t, h.upload(member, pngFile("one-more.png")))
	wantQueueFull(t, h.upload(member, pngFile("one-more.png")))
	for range 2 { // The second one is over the limit of this address.
		h.do(request{method: "POST", path: "/alliances", body: map[string]string{"name": "Mine"}})
	}
	h.do(request{method: "GET", path: "/prices", bearer: "uwm_unknown"})
	h.do(request{method: "GET", path: "/nothing-here"})
	h.breakReadings()
	h.do(request{method: "GET", path: "/prices", bearer: member})

	got := map[string]float64{}
	for _, m := range h.measurements()[problemsAnswered] {
		if m.value > 0 {
			got[m.labels["problem.type"]] = m.value
		}
	}
	want := map[string]float64{"queue-full": 2, "too-many-requests": 1, "unauthorized": 1, "not-found": 1, "internal": 1}
	if !maps.Equal(got, want) {
		t.Errorf("problems = %v, want %v", got, want)
	}
}

func TestFailedRequestsAreCountedByOperation(t *testing.T) {
	h := newHarness(t)
	failures := func() map[string]float64 {
		got := map[string]float64{}
		for _, m := range h.measurements()["api.failures"] {
			got[m.labels["http.request.method"]+" "+m.labels["http.route"]] = m.value
		}
		return got
	}

	// From the start, so that an operation's first failure counts as an increase.
	atStart := failures()
	for _, op := range []string{
		"GET /api/v1/prices", "GET /api/v1/routes", "POST /api/v1/uploads", "PATCH /api/v1/observations/{oid}",
		"POST /api/v1/alliances/links:rotate",
	} {
		if n, ok := atStart[op]; !ok || n != 0 {
			t.Errorf("%s starts at %v (there: %v), want 0", op, n, ok)
		}
	}

	member := h.createAlliance("Northern Traders").memberToken()
	h.do(request{method: "GET", path: "/prices", bearer: "uwm_unknown"}) // refused, not failed
	h.breakReadings()
	h.do(request{method: "GET", path: "/prices", bearer: member})

	want := maps.Clone(atStart)
	want["GET /api/v1/prices"] = 1
	if got := failures(); !maps.Equal(got, want) {
		t.Errorf("failures = %v, want only one of GET /api/v1/prices", got)
	}
}

// goneClient is a client that no longer takes the response's body.
type goneClient struct{ http.ResponseWriter }

func (goneClient) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

func TestAClientThatGoesAwayIsNoFailure(t *testing.T) {
	h := newHarness(t)
	r := httptest.NewRequest("GET", "/api/v1/prices", nil)
	r.Header.Set("Authorization", "Bearer "+h.createAlliance("Northern Traders").memberToken())

	h.handler.ServeHTTP(goneClient{httptest.NewRecorder()}, r)

	all := h.measurements()
	if m, _ := find(all[requestDuration], operation("GET", "/prices", "200")); m.value != 1 {
		t.Errorf("the request was counted %v times with status 200, want 1", m.value)
	}
	if m, _ := find(all[problemsAnswered], labels{"problem.type": "internal"}); m.value != 0 {
		t.Errorf("it was counted as %v internal problems, want 0", m.value)
	}
}

const (
	uploadedFiles    = "upload.files"
	uploadedFileSize = "upload.file.size"
)

func TestUploadedFilesAreCountedByOutcomeWithTheirSizes(t *testing.T) {
	h := newHarness(t, "UPLOAD_MAX_FILE_BYTES", "4096", "QUEUE_MAX_PER_ALLIANCE", "3")

	start := map[string]float64{}
	for _, m := range h.measurements()[uploadedFiles] {
		start[m.labels["outcome"]] = m.value
	}
	if want := map[string]float64{
		"accepted": 0, "duplicate": 0, "unsupported_media_type": 0, "file_too_large": 0, "video_too_long": 0, "unreadable": 0,
	}; !maps.Equal(start, want) {
		t.Errorf("the outcomes start as %v, want %v", start, want)
	}

	member := h.createAlliance("Northern Traders").memberToken()
	text := uploadFile{name: "notes.txt", data: []byte("hello")}
	big := pngFile("big.png")
	big.data = append(big.data, make([]byte, 4096)...)
	first, second := pngFile("first.png"), pngFile("second.png")
	recording := video{brand: "isom", width: 888, height: 1920, seconds: 30}.file("recording.mp4")
	for _, u := range []struct {
		files  []uploadFile
		status int
	}{
		{[]uploadFile{first, text, big}, http.StatusAccepted},
		{[]uploadFile{first}, http.StatusAccepted},                      // only a duplicate
		{[]uploadFile{text, big}, http.StatusBadRequest},                // none accepted
		{[]uploadFile{second, second}, http.StatusAccepted},             // a copy in the same upload
		{[]uploadFile{recording}, http.StatusAccepted},                  // the queue is full now
		{[]uploadFile{pngFile("more.png")}, http.StatusTooManyRequests}, // counts as a problem, not as a file
	} {
		if r := h.upload(member, u.files...); r.status != u.status {
			t.Fatalf("status = %d, want %d; body %s", r.status, u.status, r.body)
		}
	}

	all := h.measurements()
	got := map[string]float64{}
	for _, m := range all[uploadedFiles] {
		got[m.labels["outcome"]] = m.value
	}
	if want := map[string]float64{
		"accepted": 3, "duplicate": 2, "unsupported_media_type": 2, "file_too_large": 2, "video_too_long": 0, "unreadable": 0,
	}; !maps.Equal(got, want) {
		t.Errorf("outcomes = %v, want %v", got, want)
	}
	for kind, files := range map[string][]uploadFile{"image": {first, second}, "video": {recording}} {
		var bytes float64
		for _, f := range files {
			bytes += float64(len(f.data))
		}
		m, _ := find(all[uploadedFileSize], labels{"kind": kind})
		if m.value != float64(len(files)) || m.sum != bytes {
			t.Errorf("%d %s files with %v bytes, want %d with %v", int(m.value), kind, m.sum, len(files), bytes)
		}
		if !slices.Contains(m.bounds, 500e6) {
			t.Errorf("%s files have no bucket that ends at the default limit of 500 MB: %v", kind, m.bounds)
		}
	}
}

func TestTheConnectionPoolAndTheGoRuntimeAreMeasured(t *testing.T) {
	h := newHarness(t)
	h.createAlliance("Northern Traders")

	all := h.measurements()

	value := func(name string, l labels) float64 {
		t.Helper()
		m, ok := find(all[name], l)
		if !ok {
			t.Errorf("%s has no value with the labels %v: %v", name, l, all[name])
		}
		return m.value
	}
	idle := value("db.client.connection.count", labels{"db.client.connection.state": "idle"})
	used := value("db.client.connection.count", labels{"db.client.connection.state": "used"})
	limit := value("db.client.connection.max", labels{})
	if idle < 1 || used != 0 || limit < idle {
		t.Errorf("%v idle and %v used connections of %v, want at least one idle and none used", idle, used, limit)
	}
	// The first query had to wait for its connection.
	if waits := value("db.client.connection.waits", labels{}); waits < 1 {
		t.Errorf("%v waits for a connection, want at least 1", waits)
	}
	if seconds := value("db.client.connection.wait_duration", labels{}); seconds <= 0 || seconds > 60 {
		t.Errorf("waited %v seconds for connections", seconds)
	}
	if n := value("go.goroutine.count", labels{}); n < 1 {
		t.Errorf("%v goroutines", n)
	}
	if len(all["go.memory.used"]) == 0 || len(all["go.memory.gc.goal"]) == 0 {
		t.Error("nothing about the Go runtime's memory")
	}
}

// A metric must not tell who uploads how much, and each further value of a
// label costs a series.
func TestMetricsHaveNoLabelsButTheKnownOnes(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("shot.png"))
	h.do(request{method: "GET", path: "/observations/" + id, bearer: a.memberToken()})

	known := []string{
		"http.request.method", "http.route", "http.response.status_code", "problem.type", "outcome", "kind", "state",
		"db.client.connection.state", "go.memory.type",
	}
	for name, values := range h.measurements() {
		for _, m := range values {
			for label, value := range m.labels {
				if !slices.Contains(known, label) {
					t.Errorf("%s has the label %s", name, label)
				}
				if value == a.ID || value == id {
					t.Errorf("%s has the ID %s as %s", name, value, label)
				}
			}
		}
	}
}
