package app_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

// shortLease is a lease the tests wait out.
const shortLease = 200 * time.Millisecond

// waitOutLease waits until a lease of shortLease that was taken just before has
// expired by the database's clock. In Docker Desktop, that clock can be set back
// by seconds at any moment, so a fixed wait isn't enough.
func (w *worker) waitOutLease() {
	w.t.Helper()
	expired := w.databaseTime().Add(shortLease)
	for giveUp := time.Now().Add(10 * time.Second); !w.databaseTime().After(expired); {
		if time.Now().After(giveUp) {
			w.t.Fatal("the lease didn't expire within 10 seconds")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// uploadInOrder uploads the files in one request and returns their observation
// ids in order.
func (h *harness) uploadInOrder(token string, files ...uploadFile) []string {
	h.t.Helper()
	r := h.upload(token, files...)
	if r.status != http.StatusAccepted {
		h.t.Fatalf("uploading %d files: status %d, body %s", len(files), r.status, r.body)
	}
	var res uploadResult
	r.json(h.t, &res)
	ids := make([]string, len(res.Observations))
	for i, o := range res.Observations {
		ids[i] = o.ID
	}
	return ids
}

// manyFiles returns n new PNG images named <prefix>00.png, <prefix>01.png, ….
func manyFiles(prefix string, n int) []uploadFile {
	files := make([]uploadFile, n)
	for i := range files {
		files[i] = pngFile(fmt.Sprintf("%s%02d.png", prefix, i))
	}
	return files
}

func TestAlliancesTakeTurnsInTheQueue(t *testing.T) {
	h := newHarness(t)
	big := h.createAlliance("Big Batch")
	small := h.createAlliance("Single Shot")
	bigIDs := h.uploadInOrder(big.memberToken(), manyFiles("batch", 20)...)
	smallID := h.uploadOne(small.memberToken(), pngFile("one.png"))
	w := h.worker()

	// The alliance whose oldest waiting job is the oldest goes first; then
	// the other one, though big's other 19 jobs are older.
	first := w.mustClaim()
	if first.ObservationID != bigIDs[0] {
		t.Errorf("first claim is %s, want the first of the big batch %s", first.ObservationID, bigIDs[0])
	}
	w.complete(first, resultDoc())
	if second := w.mustClaim(); second.ObservationID != smallID {
		t.Errorf("second claim is %s, want the single shot %s", second.ObservationID, smallID)
	}

	// With no one else waiting, big's jobs follow in upload order.
	var rest []string
	for {
		job, ok := w.claim()
		if !ok {
			break
		}
		rest = append(rest, job.ObservationID)
	}
	if want := bigIDs[1:]; strings.Join(rest, " ") != strings.Join(want, " ") {
		t.Errorf("then claimed %v, want the rest of the batch in order %v", rest, want)
	}
}

func TestTurnsRotateAmongEveryWaitingAlliance(t *testing.T) {
	h := newHarness(t)
	owner := map[string]string{}
	for i, name := range []string{"A", "B", "C"} {
		a := h.createAlliance(name)
		for _, id := range h.uploadInOrder(a.memberToken(), manyFiles(name, 3-i)...) { // A 3, B 2, C 1
			owner[id] = name
		}
	}
	w := h.worker()

	var order []string
	for {
		job, ok := w.claim()
		if !ok {
			break
		}
		order = append(order, owner[job.ObservationID])
		w.complete(job, resultDoc())
	}
	if got, want := strings.Join(order, ""), "ABCABA"; got != want {
		t.Errorf("claimed in alliance order %s, want %s", got, want)
	}
}

func TestAnAllianceThatJustHadItsTurnWaitsForTheOthers(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("A")
	b := h.createAlliance("B")
	h.uploadInOrder(a.memberToken(), manyFiles("a", 2)...)
	w := h.worker()
	w.complete(w.mustClaim(), resultDoc()) // a's turn

	// b uploads after a's second job: b's turn comes first all the same.
	bID := h.uploadOne(b.memberToken(), pngFile("b.png"))
	if job := w.mustClaim(); job.ObservationID != bID {
		t.Errorf("claimed %s, want b's %s: a just had its turn", job.ObservationID, bID)
	}
}

func TestAJobWhoseLeaseExpiredIsTakenOver(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("shot.png"))
	died, other := h.worker(), h.worker()

	first := died.mustClaim()
	if _, ok := other.claim(); ok {
		t.Fatal("a job with a running lease was claimed again")
	}
	// Only now a short one, which could have expired before that check.
	if !died.extend(first, shortLease) {
		t.Fatal("extend_job returned false for the claimed job")
	}
	died.waitOutLease()

	second, ok := other.claim()
	if !ok || second.JobID != first.JobID || second.Attempt != 2 {
		t.Fatalf("after the lease expired: claimed %+v (%v), want attempt 2 of job %d", second, ok, first.JobID)
	}

	// The first worker comes back late: its result and failure are ignored.
	late := resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 45812, 0.95))
	if died.complete(first, late) {
		t.Error("complete_job of the first attempt returned true after the takeover")
	}
	if died.fail(first, "late failure") {
		t.Error("fail_job of the first attempt returned true after the takeover")
	}
	if died.extend(first, time.Hour) {
		t.Error("extend_job of the first attempt returned true after the takeover")
	}
	if o := h.getObservation(a.memberToken(), id); o.Status != "processing" || len(o.Readings) != 0 {
		t.Errorf("observation after the late calls = %+v, want still processing, no readings", o)
	}

	if !other.complete(second, resultDoc()) {
		t.Fatal("complete_job of the second attempt returned false")
	}
	if o := h.getObservation(a.memberToken(), id); o.Status != "done" || len(o.Readings) != 0 {
		t.Errorf("observation = %+v, want done with the second attempt's (empty) result", o)
	}
}

func TestAWorkerExtendsItsLeaseWhileItWorks(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("shot.png"))
	w, other := h.worker(), h.worker()

	job, _ := w.claimFor(shortLease)
	if !w.extend(job, time.Hour) {
		t.Fatal("extend_job returned false for the claimed job")
	}
	w.waitOutLease()
	if stolen, ok := other.claim(); ok {
		t.Fatalf("claimed %+v, whose lease was extended", stolen)
	}
	if !w.complete(job, resultDoc()) {
		t.Error("complete_job after extending returned false")
	}
	if o := h.getObservation(a.memberToken(), id); o.Status != "done" {
		t.Errorf("status = %s, want done", o.Status)
	}
	if w.extend(job, time.Hour) {
		t.Error("extend_job of a completed job returned true")
	}
}

func TestAJobWhoseThirdLeaseExpiresEndsFailed(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("crashes-the-worker.png"))
	w := h.worker()

	for attempt := 1; attempt <= 3; attempt++ {
		job, ok := w.claimFor(shortLease)
		if !ok || job.Attempt != attempt {
			t.Fatalf("claim %d: %+v (%v), want attempt %d", attempt, job, ok, attempt)
		}
		w.waitOutLease() // the worker crashed
	}

	if job, ok := w.claim(); ok {
		t.Fatalf("claimed %+v, a fourth attempt", job)
	}
	o := h.getObservation(a.memberToken(), id)
	if o.Status != "failed" || o.Error == nil || !strings.Contains(*o.Error, "3") {
		t.Errorf("observation = %+v, want failed with an error naming the 3 attempts", o)
	}
	if n := h.count("SELECT count(*) FROM jobs"); n != 0 {
		t.Errorf("%d job rows left, want none", n)
	}
}

func TestAJobWhoseThirdAttemptFailsEndsFailed(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("shot.png"))
	w := h.worker()
	for range 2 {
		w.claimFor(shortLease)
		w.waitOutLease()
	}

	job := w.mustClaim()
	if job.Attempt != 3 || !w.fail(job, "cannot decode image") {
		t.Fatalf("fail_job of %+v returned false, want attempt 3 failed", job)
	}
	o := h.getObservation(a.memberToken(), id)
	if o.Status != "failed" || o.Error == nil || *o.Error != "cannot decode image" {
		t.Errorf("observation = %+v, want failed with the worker's error", o)
	}
	if n := h.count("SELECT count(*) FROM jobs"); n != 0 {
		t.Errorf("%d job rows left, want none", n)
	}
}
