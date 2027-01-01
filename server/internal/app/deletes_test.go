package app_test

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"slices"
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
		return h.do(request{method: "DELETE", path: h.changePath(id), bearer: token})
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

func TestDeletingARecordingRemovesItsPictures(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	deleted := h.uploadOne(token, recordingFile("deleted.mp4"))
	kept := h.uploadOne(token, recordingFile("kept.mp4"))
	for _, frameMs := range []int{0, 4200, 11800} {
		h.putPicture(a, deleted, frameMs)
		h.putPicture(a, kept, frameMs)
	}

	r := h.do(request{method: "DELETE", path: h.changePath(deleted), bearer: a.adminToken()})

	if r.status != http.StatusNoContent {
		t.Fatalf("DELETE: status %d, body %s; want 204", r.status, r.body)
	}
	for _, frameMs := range []string{"0", "4200", "11800"} {
		wantProblem(t, h.frame(token, deleted, frameMs, nil), http.StatusNotFound)
		if r := h.frame(token, kept, frameMs, nil); r.status != http.StatusOK {
			t.Errorf("frame %s of the other recording: status %d, want 200", frameMs, r.status)
		}
	}
	for _, f := range h.mediaFiles() {
		if strings.Contains(f, deleted) {
			t.Errorf("media file %s is still there", f)
		}
	}
}

func TestAFileThatCannotBeRemovedDoesNotStopTheDeletion(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), recordingFile("rec.mp4"))
	h.putPicture(a, id, 0)
	h.putPicture(a, id, 11800)
	// Folders with something in them can't be removed like files.
	recording, picture := a.ID+"/"+id+".mp4", a.ID+"/"+id+"_4200ms.jpg"
	if err := os.Remove(filepath.Join(h.mediaDir, filepath.FromSlash(recording))); err != nil {
		t.Fatal(err)
	}
	h.writeMediaFile(recording+"/blocked", h.clock.Now())
	h.writeMediaFile(picture+"/blocked", h.clock.Now())

	r := h.do(request{method: "DELETE", path: h.changePath(id), bearer: a.adminToken()})

	if r.status != http.StatusNoContent {
		t.Fatalf("DELETE: status %d, body %s; want 204", r.status, r.body)
	}
	wantProblem(t, h.do(request{method: "GET", path: "/observations/" + id, bearer: a.memberToken()}), http.StatusNotFound)
	got, want := h.mediaFiles(), []string{recording + "/blocked", picture + "/blocked"}
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("the media folder holds %v, want only what can't be removed: %v", got, want)
	}

	// The cleanup gets what is left, once it can be removed.
	for _, path := range want {
		path = strings.TrimSuffix(path, "/blocked")
		if err := os.RemoveAll(filepath.Join(h.mediaDir, filepath.FromSlash(path))); err != nil {
			t.Fatal(err)
		}
		h.writeMediaFile(path, h.clock.Now().Add(-61*time.Minute))
	}
	h.cleanUp()
	if files := h.mediaFiles(); len(files) != 0 {
		t.Errorf("after the cleanup the media folder holds %v, want nothing", files)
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

	if r := h.do(request{method: "DELETE", path: h.changePath(id), bearer: *res.EditToken}); r.status != http.StatusNoContent {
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
	for name, c := range map[string]struct {
		path func(h *harness, id string) string
		want int
	}{
		// It is finished by the time it would be deleted, which whoever deletes it doesn't know.
		"the observation": {(*harness).changePath, http.StatusConflict},
		"the alliance":    {func(*harness, string) string { return "/alliances" }, http.StatusNoContent},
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
			deleted, path := make(chan response, 1), c.path(h, id)
			go func() { deleted <- h.do(request{method: "DELETE", path: path, bearer: a.adminToken()}) }()
			h.waitForBlockedQuery(ctx)
			done, err := w.completeUnchecked(job, resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))
			if err != nil || !done {
				t.Errorf("complete_job = %v, %v; want true", done, err)
			}
			if _, err := w.conn.Exec(ctx, "COMMIT"); err != nil {
				t.Errorf("committing the worker's result: %v", err)
			}

			if r := <-deleted; r.status != c.want {
				t.Errorf("DELETE: status %d, body %s; want %d", r.status, r.body, c.want)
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
