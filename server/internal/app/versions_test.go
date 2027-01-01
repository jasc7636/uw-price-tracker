package app_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"
)

// newestVersion is the version of an observation as a page that was just
// loaded has it, and 1 for an unknown one.
func (h *harness) newestVersion(id string) int {
	h.t.Helper()
	var v int
	err := connect(h.t, h.dbURL).QueryRow(context.Background(), "SELECT version FROM observations WHERE id = $1", id).Scan(&v)
	if errors.Is(err, pgx.ErrNoRows) {
		return 1
	}
	if err != nil {
		h.t.Fatalf("the version of %s: %v", id, err)
	}
	return v
}

// changePath is where an observation is changed or deleted by someone who
// knows its newest version.
func (h *harness) changePath(id string) string {
	h.t.Helper()
	return atVersion(id, h.newestVersion(id))
}

// atVersion is where an observation is changed or deleted by someone who
// knows this version.
func atVersion(id string, version int) string {
	return fmt.Sprintf("/observations/%s?version=%d", id, version)
}

func wantOutdated(t *testing.T, r response) {
	t.Helper()
	if p := wantProblem(t, r, http.StatusConflict); p.Type != "/problems/outdated-version" {
		t.Errorf("problem type %s, want /problems/outdated-version", p.Type)
	}
}

func TestAnEditNeedsTheNewestVersion(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 430, 86, 120, 0.5)))
	price := func(price, pct int) map[string]any {
		return map[string]any{"readings": []any{map[string]any{"id": "r_01", "price": price, "price_pct": pct}}}
	}
	patch := func(token string, version int, body any) response {
		return h.do(request{method: "PATCH", path: atVersion(id, version), bearer: token, body: body})
	}
	loaded := h.getObservation(a.memberToken(), id).Version

	r := patch(a.adminToken(), loaded, price(440, 88))

	var o observation
	r.json(t, &o)
	if r.status != http.StatusOK || o.Version != loaded+1 {
		t.Fatalf("status %d, version %d; want 200 and %d: %s", r.status, o.Version, loaded+1, r.body)
	}
	wantOutdated(t, patch(editToken, loaded, price(430, 86)))
	wantOutdated(t, patch(editToken, loaded+2, price(430, 86)))
	// It comes before the rules: the values may be wrong because they are outdated.
	wantOutdated(t, patch(editToken, loaded, price(1, 86)))
	o = h.getObservation(a.memberToken(), id)
	if r := o.Readings[0]; o.Version != loaded+1 || r.Price.Value != 440.0 || deref(r.EditedBy) != "admin" {
		t.Errorf("version %d, price %v by %v; want %d and the admin's 440", o.Version, r.Price.Value, deref(r.EditedBy), loaded+1)
	}
	if r := patch(editToken, loaded+1, price(430, 86)); r.status != http.StatusOK {
		t.Errorf("with the newest version: status %d, body %s", r.status, r.body)
	}
	wantProblem(t, h.do(request{method: "PATCH", path: "/observations/" + id, bearer: editToken, body: price(440, 88)}), http.StatusBadRequest)
}

func TestOfEditsAtTheSameTimeOneIsStored(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id, _ := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 430, 86, 120, 0.5)))
	path := h.changePath(id)
	const edits = 8
	answers := make(chan response, edits)
	for range edits {
		go func() {
			answers <- h.do(request{method: "PATCH", path: path, bearer: a.adminToken(), body: map[string]any{"readings": []any{
				map[string]any{"city": "Seville", "item": "Dye", "price": 300, "price_pct": 100},
			}}})
		}()
	}

	var statuses []int
	for range edits {
		r := <-answers
		if r.status != http.StatusOK {
			wantOutdated(t, r)
		}
		statuses = append(statuses, r.status)
	}

	slices.Sort(statuses)
	if want := append([]int{200}, slices.Repeat([]int{409}, edits-1)...); !slices.Equal(statuses, want) {
		t.Errorf("statuses %v, want %v", statuses, want)
	}
	if o := h.getObservation(a.memberToken(), id); len(o.Readings) != 2 {
		t.Errorf("%d readings, want 2: Dye was added once", len(o.Readings))
	}
}

func TestDeletingNeedsTheNewestVersion(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 430, 86, 120, 0.5)))
	loaded := h.getObservation(a.memberToken(), id).Version
	h.mustPatch(a.adminToken(), id, map[string]any{"readings": []any{map[string]any{"id": "r_01", "stock": 5}}})

	for _, version := range []int{loaded, 0, -1, loaded + 2} {
		wantOutdated(t, h.do(request{method: "DELETE", path: atVersion(id, version), bearer: editToken}))
	}
	wantProblem(t, h.do(request{method: "DELETE", path: "/observations/" + id, bearer: editToken}), http.StatusBadRequest)

	h.getObservation(a.memberToken(), id)
	if r := h.do(request{method: "DELETE", path: atVersion(id, loaded+1), bearer: editToken}); r.status != http.StatusNoContent {
		t.Errorf("with the newest version: status %d, body %s", r.status, r.body)
	}
}

func TestAWaitingUploadCanBeDeletedUntilItIsFinished(t *testing.T) {
	for name, finish := range map[string]func(*worker, claimedJob){
		"read":   func(w *worker, job claimedJob) { w.complete(job, resultDoc()) },
		"failed": func(w *worker, job claimedJob) { w.fail(job, "The file is damaged.") },
	} {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t)
			a := h.createAlliance("Northern Traders")
			token := a.memberToken()
			first, second := h.uploadOne(token, pngFile("one.png")), h.uploadOne(token, pngFile("two.png"))
			waiting := h.getObservation(token, first).Version
			w := h.worker()

			// That it is being read now makes no difference.
			job := w.mustClaim()
			if r := h.do(request{method: "DELETE", path: atVersion(first, waiting), bearer: a.adminToken()}); r.status != http.StatusNoContent {
				t.Errorf("while it is read: status %d, body %s; want 204", r.status, r.body)
			}
			w.complete(job, resultDoc())

			waiting = h.getObservation(token, second).Version
			finish(w, w.mustClaim())
			wantOutdated(t, h.do(request{method: "DELETE", path: atVersion(second, waiting), bearer: a.adminToken()}))
			h.getObservation(token, second)
		})
	}
}
