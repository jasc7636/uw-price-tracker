package app_test

import (
	"context"
	"maps"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"uncharted-waters/server/internal/dbtest"
)

const (
	queuedJobs        = "queue.jobs"
	oldestWaitingAge  = "queue.oldest_waiting.age"
	storedMedia       = "media.stored"
	configuredWorkers = "workers.configured"
)

// queueFigures returns the figures of the queue, the stored files and the
// workers, which the server sends only while it can reach the database. One that wasn't sent is missing.
func (h *harness) queueFigures() map[string]float64 {
	h.t.Helper()
	all := h.measurements()
	figures := map[string]float64{}
	for _, name := range []string{queuedJobs, oldestWaitingAge, storedMedia, configuredWorkers} {
		for _, m := range all[name] {
			key := name
			if state := m.labels["state"]; state != "" {
				key += " " + state
			}
			figures[key] = m.value
		}
	}
	return figures
}

// queuedAgo makes the observation's job one that was queued some time ago.
// Jobs go by the database's clock, which tests can't set.
func (h *harness) queuedAgo(observationID string, ago time.Duration) {
	h.t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, h.dbURL)
	if err != nil {
		h.t.Fatalf("connecting to the test database: %v", err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, "UPDATE jobs SET created_at = now() - $1::interval WHERE observation_id = $2",
		ago, observationID); err != nil {
		h.t.Fatalf("setting when the job was queued: %v", err)
	}
}

func TestTheQueueIsMeasured(t *testing.T) {
	h := newHarness(t, "WORKER_COUNT", "3")
	alliance := h.createAlliance("Northern Traders")
	member, admin := alliance.memberToken(), alliance.adminToken()
	w := h.worker()
	want := func(when string, waiting, processing float64, age time.Duration, bytes int) {
		t.Helper()
		got := h.queueFigures()
		// The database's clock goes on between the calls.
		if took := got[oldestWaitingAge] - age.Seconds(); took < 0 || took > 30 {
			t.Errorf("%s, the oldest waiting job is %v s old, want %v", when, got[oldestWaitingAge], age)
		}
		delete(got, oldestWaitingAge)
		if want := map[string]float64{
			queuedJobs + " waiting": waiting, queuedJobs + " processing": processing,
			storedMedia: float64(bytes), configuredWorkers: 3,
		}; !maps.Equal(got, want) {
			t.Errorf("%s, the figures are %v, want %v", when, got, want)
		}
	}

	want("without a job", 0, 0, 0, 0)

	first, second, third := pngFile("1.png"), pngFile("2.png"), pngFile("3.png")
	size := len(first.data) + len(second.data) + len(third.data)
	ids := h.uploadInOrder(member, first, second, third)
	h.queuedAgo(ids[0], 3*time.Hour)
	h.queuedAgo(ids[1], 2*time.Hour)
	h.queuedAgo(ids[2], time.Hour)
	want("with three new jobs", 3, 0, 3*time.Hour, size)

	processing := w.mustClaim()
	want("with the oldest in processing", 2, 1, 2*time.Hour, size)

	died, _ := w.claimFor(shortLease)
	if died.ObservationID != ids[1] {
		t.Fatalf("claimed %s, want %s", died.ObservationID, ids[1])
	}
	w.waitOutLease()
	// It waits for another worker, as old as it is.
	want("with one whose lease has run out", 2, 1, 2*time.Hour, size)

	w.complete(processing, resultDoc())
	w.fail(w.mustClaim(), "unreadable")
	w.complete(w.mustClaim(), resultDoc())
	want("with every job finished", 0, 0, 0, size)

	if r := h.do(request{method: "DELETE", path: "/observations/" + ids[0], bearer: admin}); r.status != http.StatusNoContent {
		t.Fatalf("deleting: status %d, body %s", r.status, r.body)
	}
	want("after deleting one", 0, 0, 0, size-len(first.data))
}

func TestPicturesDoNotCountAsStoredUploads(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	recording := recordingFile("rec.mp4")
	id := h.uploadOne(a.memberToken(), recording)
	h.putPicture(a, id, 0)
	h.putPicture(a, id, 4200)

	if got, want := h.queueFigures()[storedMedia], float64(len(recording.data)); got != want {
		t.Errorf("stored uploads = %v bytes, want the recording's %v", got, want)
	}
}

func TestTheQueuesFiguresAreLeftOutWithoutADatabase(t *testing.T) {
	proxy := newDatabaseProxy(t, dbtest.New(t))
	h := startServer(t, proxy.url)
	if got := h.queueFigures(); len(got) != 5 {
		t.Fatalf("with a database, the figures are %v, want 5", got)
	}

	proxy.stop()

	if got := h.queueFigures(); len(got) != 0 {
		t.Errorf("without a database, the figures are %v, want none", got)
	}
	// The others are still sent, among them those that show what is wrong.
	if all := h.measurements(); len(all["go.goroutine.count"]) == 0 || len(all[problemsAnswered]) == 0 {
		t.Error("without a database, other metrics are missing too")
	}
	if logs := h.logs.String(); !strings.Contains(logs, "measuring the queue failed") {
		t.Errorf("the log doesn't say why the figures are missing: %s", logs)
	}
}

func TestADatabaseThatHangsDelaysMetricsOnlyShortly(t *testing.T) {
	proxy := newDatabaseProxy(t, dbtest.New(t))
	h := startServer(t, proxy.url)
	t.Cleanup(proxy.stop) // before the server's cleanup, which would wait for the hanging connection
	h.queueFigures()

	proxy.hang()

	start := time.Now()
	if got := h.queueFigures(); len(got) != 0 {
		t.Errorf("the figures are %v, want none", got)
	}
	if took := time.Since(start); took > 5*time.Second {
		t.Errorf("collecting the metrics took %v, want about 2 s", took)
	}
}
