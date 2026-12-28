package app_test

import (
	"context"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func TestDeletingAnObservationRemovesItsReadingsAndFile(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	r := h.upload(a.memberToken(), pngFile("one.png"), pngFile("two.png"))
	var res uploadResult
	r.json(t, &res)
	editToken := *res.EditToken
	one, two := res.Observations[0].ID, res.Observations[1].ID
	w := h.worker()
	w.complete(w.mustClaim(), resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))
	w.complete(w.mustClaim(), resultDoc(ocrReading("Lisbon", "Tobacco", 450, 90, 80, 0.95)))

	del := func(token, id string) response {
		return h.do(request{method: "DELETE", path: "/observations/" + id, bearer: token})
	}
	if r := del(editToken, one); r.status != http.StatusNoContent || len(r.body) != 0 {
		t.Fatalf("DELETE: status %d, body %s; want 204 without a body", r.status, r.body)
	}

	wantProblem(t, h.do(request{method: "GET", path: "/observations/" + one, bearer: a.memberToken()}), http.StatusNotFound)
	for _, f := range h.mediaFiles() {
		if strings.Contains(f, one) {
			t.Errorf("media file %s is still there", f)
		}
	}
	if dump := h.dumpDatabase(); strings.Contains(dump, one) {
		t.Errorf("the database still mentions %s:\n%s", one, dump)
	}
	if l := h.prices(a.memberToken(), ""); len(l.Prices) != 1 || l.Prices[0].City != "Lisbon" {
		t.Errorf("prices = %+v, want only Lisbon's", l.Prices)
	}
	wantProblem(t, del(editToken, one), http.StatusNotFound)

	// The token works while one of its observations is left.
	h.mustPatch(editToken, two, map[string]any{"readings": []any{map[string]any{"id": "r_01", "stock": 5}}})
	if r := del(a.adminToken(), two); r.status != http.StatusNoContent {
		t.Fatalf("DELETE with the admin token: status %d, body %s", r.status, r.body)
	}
	unknown := wantProblem(t, del(editToken, two), http.StatusUnauthorized)
	madeUp := wantProblem(t, del("uwe_made-up", two), http.StatusUnauthorized)
	if !reflect.DeepEqual(unknown, madeUp) {
		t.Errorf("used-up token: %+v, want the same 401 as a made-up one: %+v", unknown, madeUp)
	}
}

func TestAnObservationCanBeDeletedWhileItIsProcessed(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	r := h.upload(a.memberToken(), pngFile("shot.png"))
	var res uploadResult
	r.json(t, &res)
	id := res.Observations[0].ID
	w := h.worker()
	job := w.mustClaim()

	if r := h.do(request{method: "DELETE", path: "/observations/" + id, bearer: *res.EditToken}); r.status != http.StatusNoContent {
		t.Fatalf("DELETE: status %d, body %s; want 204", r.status, r.body)
	}

	if w.complete(job, resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95))) {
		t.Error("complete_job = true, want false: the job went with its observation")
	}
	if l := h.prices(a.memberToken(), ""); len(l.Prices) != 0 {
		t.Errorf("prices = %+v, want none", l.Prices)
	}
}

// The queue functions lock a job before its observation. A deletion that locks
// them the other way round ends in a deadlock with a worker.
func TestDeletingWhileAWorkerSavesItsResult(t *testing.T) {
	for name, path := range map[string]func(id string) string{
		"the observation": func(id string) string { return "/observations/" + id },
		"the alliance":    func(string) string { return "/alliances" },
	} {
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			h := newHarness(t)
			a := h.createAlliance("Northern Traders")
			id := h.uploadOne(a.memberToken(), pngFile("shot.png"))
			w := h.worker()
			job := w.mustClaim()

			// The worker's transaction has locked the job, as complete_job does
			// first, when the deletion starts.
			if _, err := w.conn.Exec(ctx, "BEGIN"); err != nil {
				t.Fatal(err)
			}
			w.extend(job, time.Minute)
			deleted := make(chan response, 1)
			go func() { deleted <- h.do(request{method: "DELETE", path: path(id), bearer: a.adminToken()}) }()
			h.waitForBlockedQuery(ctx)
			done, err := w.completeUnchecked(job, resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))
			if err != nil || !done {
				t.Errorf("complete_job = %v, %v; want true", done, err)
			}
			if _, err := w.conn.Exec(ctx, "COMMIT"); err != nil {
				t.Errorf("committing the worker's result: %v", err)
			}

			if r := <-deleted; r.status != http.StatusNoContent {
				t.Errorf("DELETE: status %d, body %s; want 204", r.status, r.body)
			}
		})
	}
}

// waitForBlockedQuery returns once a query on the test's database waits for a
// lock that another transaction holds.
func (h *harness) waitForBlockedQuery(ctx context.Context) {
	h.t.Helper()
	conn, err := pgx.Connect(ctx, h.dbURL)
	if err != nil {
		h.t.Fatal(err)
	}
	defer conn.Close(context.Background())
	for blocked := false; !blocked; time.Sleep(5 * time.Millisecond) {
		if err := conn.QueryRow(ctx, `
			SELECT EXISTS (SELECT FROM pg_stat_activity
			               WHERE datname = current_database() AND wait_event_type = 'Lock')`,
		).Scan(&blocked); err != nil {
			h.t.Fatalf("waiting for a blocked query: %v", err)
		}
	}
}
