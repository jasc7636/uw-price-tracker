package app_test

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// wantTooManyUnfinished checks that r is a 429 for too many unfinished uploads
// and returns the problem.
func wantTooManyUnfinished(t *testing.T, r response) problem {
	t.Helper()
	p, retry := wantQueueFull(t, r)
	if retry != 60 {
		t.Errorf("Retry-After = %d, want 60", retry)
	}
	return p
}

func TestUnfinishedUploadsAreLimitedPerAllianceAndOnTheServer(t *testing.T) {
	h := newHarness(t, "UPLOAD_UNFINISHED_MAX_PER_ALLIANCE", "2", "UPLOAD_UNFINISHED_MAX_TOTAL", "3")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	rec := recording("rec.mp4")
	first := h.sendInChunks(a.memberToken(), rec)
	h.mustStartChunked(a.adminToken(), rec)

	p := wantTooManyUnfinished(t, h.startChunked(a.memberToken(), rec))
	if !strings.Contains(p.Detail, "at most 2 ") {
		t.Errorf("detail = %q, want the alliance's own limit", p.Detail)
	}
	// The limit is the alliance's own, until the server's is reached.
	h.mustStartChunked(b.memberToken(), rec)
	wantServerBusy(t, wantTooManyUnfinished(t, h.startChunked(b.memberToken(), rec)))

	// A finished one makes room, although it can be completed again.
	h.mustCompleteChunked(a.memberToken(), first)
	h.mustCompleteChunked(a.memberToken(), first)
	h.mustStartChunked(b.memberToken(), rec)
}

func TestUnfinishedUploadsAreLimitedTo5PerAllianceAnd20OnTheServerByDefault(t *testing.T) {
	h := newHarness(t)
	rec := recording("rec.mp4")
	for i := range 4 {
		token := h.createAlliance(fmt.Sprintf("Alliance %d", i)).memberToken()
		for range 5 {
			h.mustStartChunked(token, rec)
		}
		if p := wantTooManyUnfinished(t, h.startChunked(token, rec)); !strings.Contains(p.Detail, "at most 5 ") {
			t.Errorf("detail = %q, want the alliance's limit of 5", p.Detail)
		}
	}
	wantServerBusy(t, wantTooManyUnfinished(t, h.startChunked(h.createAlliance("The fifth").memberToken(), rec)))
}

func TestParallelStartsCantTogetherExceedALimit(t *testing.T) {
	for _, tc := range []struct {
		name, limit  string
		sameAlliance bool
	}{
		{"alliance", "UPLOAD_UNFINISHED_MAX_PER_ALLIANCE", true},
		{"server", "UPLOAD_UNFINISHED_MAX_TOTAL", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newHarness(t, tc.limit, "3")
			tokens := make([]string, 12)
			for i := range tokens {
				if i == 0 || !tc.sameAlliance {
					tokens[i] = h.createAlliance(fmt.Sprintf("Alliance %d", i)).memberToken()
				} else {
					tokens[i] = tokens[0]
				}
			}

			statuses := make([]int, len(tokens))
			start := make(chan struct{})
			var wg sync.WaitGroup
			for i, token := range tokens {
				wg.Go(func() {
					<-start
					statuses[i] = h.startChunked(token, recording("rec.mp4")).status
				})
			}
			close(start)
			wg.Wait()

			got := map[int]int{}
			for _, s := range statuses {
				got[s]++
			}
			if got[http.StatusCreated] != 3 || got[http.StatusTooManyRequests] != 9 {
				t.Errorf("answers by status = %v, want 3 started and 9 refused under a limit of 3", got)
			}
		})
	}
}

func TestUnfinishedUploadsDontCountTowardsTheQueueCaps(t *testing.T) {
	h := newHarness(t, "QUEUE_MAX_PER_ALLIANCE", "1", "QUEUE_MAX_TOTAL", "1")
	token := h.createAlliance("Northern Traders").memberToken()
	h.mustStartChunked(token, recording("first.mp4"))
	h.sendInChunks(token, recording("second.mp4"))

	h.uploadOne(token, pngFile("shot.png"))
}

// after sets the clock to d after the harness's start.
func (h *harness) after(d time.Duration) { h.clock.Set(startTime.Add(d)) }

func TestAnUnfinishedUploadExpires30MinutesAfterItsLastWholeChunk(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	idle, active := h.mustStartChunked(token, rec), h.mustStartChunked(token, rec)

	h.after(30*time.Minute - time.Second)
	h.mustSendChunks(token, active, rec, 1)
	h.after(30 * time.Minute)
	h.wantEnded(token, idle) // without a chunk, its start counts

	// Neither a chunk that breaks off nor an attempt to complete it counts.
	h.after(50 * time.Minute)
	wantProblem(t, h.do(request{method: "PUT", path: "/uploads/chunked/" + active.ID + "/chunks/2", bearer: token,
		reader: &brokenReader{bytes.NewReader(make([]byte, 100))}, contentLength: 150}), http.StatusBadRequest)
	wantProblem(t, h.completeChunked(token, active), http.StatusConflict)

	h.after(60*time.Minute - 2*time.Second)
	h.mustSendChunks(token, active, rec, 1) // again counts too
	h.after(90*time.Minute - 3*time.Second)
	h.mustSendChunks(token, active, rec, 2, 3)
	h.after(120*time.Minute - 3*time.Second)
	h.wantEnded(token, active)
}

func TestWhenAnUploadExpiresIsASetting(t *testing.T) {
	h := newHarness(t, "UPLOAD_UNFINISHED_MINUTES", "2")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.sendInChunks(token, rec)

	h.after(2*time.Minute - time.Second)
	h.wantStored(token, u, rec)
	u = h.sendInChunks(token, recording("other.mp4"))
	h.after(4 * time.Minute)
	h.wantEnded(token, u)
}

func TestExpiredUploadsDontCountTowardsTheLimits(t *testing.T) {
	h := newHarness(t, "UPLOAD_UNFINISHED_MAX_PER_ALLIANCE", "1", "UPLOAD_UNFINISHED_MAX_TOTAL", "2")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	c := h.createAlliance("Eastern Traders")
	rec := recording("rec.mp4")
	h.sendInChunks(a.memberToken(), rec)
	h.sendInChunks(b.memberToken(), rec)
	wantTooManyUnfinished(t, h.startChunked(a.memberToken(), rec))
	wantTooManyUnfinished(t, h.startChunked(c.memberToken(), rec))

	h.after(30 * time.Minute)

	if files := h.mediaFiles(); len(files) != 2 {
		t.Fatalf("media folder holds %v, want the chunks of both expired uploads", files)
	}
	h.mustStartChunked(a.memberToken(), rec)
	h.mustStartChunked(c.memberToken(), rec)
}

// readAt sets the clock when its data is read.
type readAt struct {
	h  *harness
	at time.Duration
	r  io.Reader
}

func (r readAt) Read(p []byte) (int, error) {
	r.h.after(r.at)
	return r.r.Read(p)
}

func TestAChunkThatArrivesAfterTheUploadExpiredIsTooLate(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.mustStartChunked(token, rec)

	r := h.do(request{method: "PUT", path: "/uploads/chunked/" + u.ID + "/chunks/1", bearer: token,
		reader: readAt{h, 31 * time.Minute, bytes.NewReader(rec.data)}, contentLength: int64(len(rec.data))})

	wantProblem(t, r, http.StatusNotFound)
	h.wantEnded(token, u)
	if files := h.mediaFiles(); len(files) != 0 {
		t.Errorf("media folder holds %v, want nothing", files)
	}
}

func TestTheCleanupDeletesExpiredUploads(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	rec := recording("rec.mp4")
	expired, active := h.sendInChunks(a.memberToken(), rec), h.mustStartChunked(b.memberToken(), rec)
	h.mustSendChunks(b.memberToken(), active, rec, 1)
	// The active one is slow: its first chunk is over an hour old in the end.
	for i := range 3 {
		h.after(time.Duration(i+1) * 25 * time.Minute)
		h.mustSendChunks(b.memberToken(), active, rec, 2)
	}
	for _, chunk := range h.mediaFiles() {
		if strings.HasSuffix(chunk, "/1.part") {
			h.touchMediaFile(chunk, startTime)
		}
	}

	h.cleanUp()

	files := h.mediaFiles()
	slices.Sort(files)
	folder := b.ID + "/" + active.ID
	if want := []string{folder + "/1.part", folder + "/2.part"}; !slices.Equal(files, want) {
		t.Errorf("after the cleanup the media folder holds %v, want only the chunks of the active upload: %v", files, want)
	}
	h.wantEnded(a.memberToken(), expired)
	h.mustSendChunks(b.memberToken(), active, rec, 3)
	h.wantStored(b.memberToken(), active, rec)
}

// whileCompleting completes the upload, calls during once that has begun but
// no chunk has been read yet, and returns the answer.
func (h *harness) whileCompleting(token string, u chunkedUpload, during func()) response {
	h.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, h.dbURL)
	if err != nil {
		h.t.Fatal(err)
	}
	defer conn.Close(context.Background())
	// Before it reads the chunks, the server looks whether the queue has room.
	if _, err := conn.Exec(ctx, "BEGIN; LOCK TABLE jobs IN ACCESS EXCLUSIVE MODE"); err != nil {
		h.t.Fatal(err)
	}
	completed := make(chan response, 1)
	go func() { completed <- h.completeChunked(token, u) }()
	h.waitForBlockedQuery(ctx)
	during()
	if _, err := conn.Exec(ctx, "COMMIT"); err != nil {
		h.t.Fatal(err)
	}
	return <-completed
}

// wantCompleted checks that r accepts f, and that nothing but f is stored.
func (h *harness) wantCompleted(token string, r response, f uploadFile) {
	h.t.Helper()
	if r.status != http.StatusAccepted {
		h.t.Fatalf("completing the upload: status %d, body %s; want 202", r.status, r.body)
	}
	var res uploadResult
	r.json(h.t, &res)
	if m := h.media(token, res.Observations[0].ID, nil); !bytes.Equal(m.body, f.data) {
		h.t.Errorf("media: status %d, %d bytes that aren't those of %s", m.status, len(m.body), f.name)
	}
	if files := h.mediaFiles(); len(files) != 1 {
		h.t.Errorf("media folder holds %v, want only %s", files, f.name)
	}
}

func TestTheCleanupSparesAnUploadThatExpiresWhileItIsCompleted(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.sendInChunks(token, rec)

	r := h.whileCompleting(token, u, func() {
		h.after(31 * time.Minute)
		h.cleanUp()
	})

	h.wantCompleted(token, r, rec)
}

func (h *harness) discardChunked(token string, u chunkedUpload) response {
	h.t.Helper()
	return h.do(request{method: "DELETE", path: "/uploads/chunked/" + u.ID, bearer: token})
}

func TestADiscardedUploadFreesItsPlaceAtOnce(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150", "UPLOAD_UNFINISHED_MAX_PER_ALLIANCE", "2")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	_, editToken := h.processEditable(a.memberToken(), resultDoc())
	stored := h.mediaFiles()
	rec := recording("rec.mp4")
	other := h.sendInChunks(a.memberToken(), rec)
	u := h.mustStartChunked(a.memberToken(), rec)
	h.mustSendChunks(a.memberToken(), u, rec, 1, 2)
	wantTooManyUnfinished(t, h.startChunked(a.memberToken(), rec))

	// Only the alliance's member and admin tokens may do it.
	theirs := h.discardChunked(b.adminToken(), u)
	wantProblem(t, theirs, http.StatusNotFound)
	unknown := h.discardChunked(b.adminToken(), chunkedUpload{ID: "01JE5Q8M3XK2T4V7W9Y0Z1A2B3"})
	if unknown.status != http.StatusNotFound || !bytes.Equal(theirs.body, unknown.body) {
		t.Errorf("another alliance's upload: %s; want the same as for an unknown ID: %s", theirs.body, unknown.body)
	}
	wantProblem(t, h.discardChunked(editToken, u), http.StatusForbidden)

	if r := h.discardChunked(a.adminToken(), u); r.status != http.StatusNoContent || len(r.body) != 0 {
		t.Fatalf("discarding: status %d, body %s; want 204 without one", r.status, r.body)
	}

	h.wantEnded(a.memberToken(), u)
	wantProblem(t, h.discardChunked(a.memberToken(), u), http.StatusNotFound)
	h.mustStartChunked(a.memberToken(), rec)
	if files := h.mediaFiles(); len(files) != len(stored)+other.Chunks {
		t.Errorf("media folder holds %v, want nothing of the discarded upload", files)
	}
	h.wantStored(a.memberToken(), other, rec)
}

func TestAnExpiredUploadCantBeDiscarded(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()
	u := h.sendInChunks(token, recording("rec.mp4"))
	h.after(30 * time.Minute)

	wantProblem(t, h.discardChunked(token, u), http.StatusNotFound)
}

func TestDeletingAnAllianceDeletesItsUnfinishedUploads(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150", "UPLOAD_UNFINISHED_MAX_TOTAL", "2")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	rec := recording("rec.mp4")
	h.mustCompleteChunked(a.memberToken(), h.sendInChunks(a.memberToken(), recording("completed.mp4")))
	h.sendInChunks(a.memberToken(), rec)
	theirs := h.sendInChunks(b.memberToken(), rec)
	wantServerBusy(t, wantTooManyUnfinished(t, h.startChunked(b.memberToken(), rec)))

	if r := h.do(request{method: "DELETE", path: "/alliances", bearer: a.adminToken()}); r.status != http.StatusNoContent {
		t.Fatalf("deleting the alliance: status %d, body %s", r.status, r.body)
	}

	if files := h.mediaFiles(); len(files) != theirs.Chunks {
		t.Errorf("media folder holds %v, want only the other alliance's chunks", files)
	}
	h.mustStartChunked(b.memberToken(), rec)
	h.wantStored(b.memberToken(), theirs, rec)
}

func TestALateChunkLeavesAnUploadThatIsBeingCompletedAlone(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.sendInChunks(token, rec)

	r := h.whileCompleting(token, u, func() {
		// Sent again, it arrives only after the upload has expired.
		wantProblem(t, h.do(request{method: "PUT", path: "/uploads/chunked/" + u.ID + "/chunks/1", bearer: token,
			reader: readAt{h, 31 * time.Minute, bytes.NewReader(u.chunkOf(rec, 1))}, contentLength: 150}), http.StatusNotFound)
	})

	h.wantCompleted(token, r, rec)
}
