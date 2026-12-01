package app_test

import (
	"bytes"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"
)

// uploadMany uploads n new images in requests of at most 20 files and fails
// the test unless every request is accepted.
func (h *harness) uploadMany(token string, n int) {
	h.t.Helper()
	for n > 0 {
		files := manyFiles("shot", min(n, 20))
		if r := h.upload(token, files...); r.status != http.StatusAccepted {
			h.t.Fatalf("uploading %d files: status %d, body %s", len(files), r.status, r.body)
		}
		n -= len(files)
	}
}

// wantQueueFull checks that r is a 429 queue-full problem with a Retry-After
// header and returns the problem and the header's seconds.
func wantQueueFull(t *testing.T, r response) (problem, int) {
	t.Helper()
	p := wantProblem(t, r, http.StatusTooManyRequests)
	if p.Type != "/problems/queue-full" {
		t.Errorf("problem type = %q, want /problems/queue-full", p.Type)
	}
	retry, err := strconv.Atoi(r.header.Get("Retry-After"))
	if err != nil {
		t.Errorf("Retry-After = %q, want whole seconds", r.header.Get("Retry-After"))
	}
	return p, retry
}

// wantServerBusy checks that the detail of a full server's 429 says only
// that the server is busy: nothing about other alliances, not even a number.
func wantServerBusy(t *testing.T, p problem) {
	t.Helper()
	if !strings.Contains(strings.ToLower(p.Detail), "server busy") || strings.ContainsAny(p.Detail, "0123456789") {
		t.Errorf("detail = %q, want only that the server is busy", p.Detail)
	}
}

// uploadCounted sends the files to POST /uploads and returns the response
// and how many bytes of the body the server read.
func (h *harness) uploadCounted(token string, files ...uploadFile) (response, int64) {
	h.t.Helper()
	body, contentType := multipartBody(h.t, files...)
	reader := &countingReader{r: bytes.NewReader(body)}
	r := h.do(request{method: "POST", path: "/uploads", bearer: token, reader: reader,
		contentLength: int64(len(body)), header: http.Header{"Content-Type": {contentType}}})
	return r, reader.n
}

func TestAnAllianceAtItsCapIsRefusedBeforeTheBodyIsRead(t *testing.T) {
	h := newHarness(t, "QUEUE_MAX_PER_ALLIANCE", "3")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	h.uploadMany(a.memberToken(), 3)

	r, read := h.uploadCounted(a.memberToken(), pngFile("one-more.png"))
	p, _ := wantQueueFull(t, r)
	if !strings.Contains(p.Detail, "3") {
		t.Errorf("detail = %q, want the alliance's cap", p.Detail)
	}
	if read != 0 {
		t.Errorf("read %d bytes of an upload to a full alliance, want none", read)
	}
	if n := h.count("SELECT count(*) FROM observations"); n != 3 {
		t.Errorf("%d observations, want the 3 queued", n)
	}

	// A job in processing still counts; a finished one doesn't.
	w := h.worker()
	job := w.mustClaim() // the oldest: one of a's
	r, _ = h.uploadCounted(a.memberToken(), pngFile("one-more.png"))
	wantQueueFull(t, r)
	if !w.complete(job, resultDoc()) {
		t.Fatal("complete_job returned false")
	}
	h.uploadOne(a.memberToken(), pngFile("one-more.png"))

	// So does a failed one.
	job = w.mustClaim()
	w.fail(job, "cannot decode image")
	h.uploadOne(a.memberToken(), pngFile("and-another.png"))

	// The cap is the alliance's own: another alliance may still upload.
	h.uploadOne(b.memberToken(), pngFile("theirs.png"))
}

func TestAServerAtItsCapIsBusyForEveryAlliance(t *testing.T) {
	h := newHarness(t, "QUEUE_MAX_TOTAL", "4")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	h.uploadMany(a.memberToken(), 4)

	for _, token := range []string{a.memberToken(), b.memberToken()} {
		r, read := h.uploadCounted(token, pngFile("one-more.png"))
		p, _ := wantQueueFull(t, r)
		// Nothing about the other alliances' uploads: no cap, no count.
		wantServerBusy(t, p)
		if read != 0 {
			t.Errorf("read %d bytes of an upload to a full server, want none", read)
		}
	}
	if n := h.count("SELECT count(*) FROM observations"); n != 4 {
		t.Errorf("%d observations, want the 4 queued", n)
	}
}

func TestAnUploadThatWouldExceedACapIsRefusedAsAWhole(t *testing.T) {
	h := newHarness(t, "QUEUE_MAX_PER_ALLIANCE", "5", "QUEUE_MAX_TOTAL", "8")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	first, second := pngFile("first.png"), pngFile("second.png")
	if status, _ := h.uploadOutcomes(a.memberToken(), first, second, pngFile("third.png")); status != http.StatusAccepted {
		t.Fatalf("first upload: status %d", status)
	}
	stored := h.mediaFiles()

	// 3 + 3 > 5: none of the three is stored.
	r := h.upload(a.memberToken(), pngFile("a.png"), pngFile("b.png"), pngFile("c.png"))
	p, _ := wantQueueFull(t, r)
	if !strings.Contains(p.Detail, "5") {
		t.Errorf("detail = %q, want the alliance's cap", p.Detail)
	}
	if n := h.count("SELECT count(*) FROM observations"); n != 3 {
		t.Errorf("%d observations after a refused upload, want the 3 from before", n)
	}
	if files := h.mediaFiles(); !equalSets(files, stored) {
		t.Errorf("media folder holds %v after a refused upload, want only %v", files, stored)
	}

	// Duplicates and rejected files don't count, and a video counts as one
	// file: 3 + 2 fits.
	status, got := h.uploadOutcomes(a.memberToken(),
		first, second, // duplicates
		pngFile("fourth.png"),
		video{brand: "isom", width: 888, height: 1920, seconds: 30}.file("recording.mp4"),
		uploadFile{name: "notes.txt", data: []byte("not an image")},
	)
	want := map[string]string{
		"first.png": "duplicate", "second.png": "duplicate", "fourth.png": "queued",
		"recording.mp4": "queued", "notes.txt": "unsupported_media_type",
	}
	if status != http.StatusAccepted || !equalMaps(got, want) {
		t.Errorf("status %d, outcomes %v; want 202 with %v", status, got, want)
	}

	// The server's cap: 5 + 4 > 8, though b has room.
	r = h.upload(b.memberToken(), pngFile("a.png"), pngFile("b.png"), pngFile("c.png"), pngFile("d.png"))
	p, _ = wantQueueFull(t, r)
	wantServerBusy(t, p)
	if n := h.count("SELECT count(*) FROM observations"); n != 5 {
		t.Errorf("%d observations after a refused upload, want 5", n)
	}
	h.uploadMany(b.memberToken(), 3) // 5 + 3 fits
}

func TestQueueCapsAre30PerAllianceAnd150InTotalByDefault(t *testing.T) {
	h := newHarness(t)
	var alliances []createdAlliance
	for i := range 6 {
		alliances = append(alliances, h.createAlliance(fmt.Sprintf("Alliance %d", i)))
	}
	h.uploadMany(alliances[0].memberToken(), 30)
	p, _ := wantQueueFull(t, h.upload(alliances[0].memberToken(), pngFile("31st.png")))
	if !strings.Contains(p.Detail, "30") {
		t.Errorf("detail = %q, want the alliance's cap of 30", p.Detail)
	}

	for _, a := range alliances[1:5] {
		h.uploadMany(a.memberToken(), 30)
	}
	p, _ = wantQueueFull(t, h.upload(alliances[5].memberToken(), pngFile("151st.png")))
	wantServerBusy(t, p)
}

func TestRetryAfterEstimatesTheWaitFromTheJobsAhead(t *testing.T) {
	h := newHarness(t, "QUEUE_MAX_PER_ALLIANCE", "400", "QUEUE_MAX_TOTAL", "400")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	h.uploadMany(a.memberToken(), 50)
	h.uploadMany(b.memberToken(), 40)
	retryAfter := func(token string) int {
		t.Helper()
		// 20 more files never fit the caps set below.
		_, retry := wantQueueFull(t, h.upload(token, manyFiles("extra", 20)...))
		return retry
	}

	// An alliance at its own cap waits for its own jobs: 2 s each, shared by
	// the workers, but at least 30 s. The other alliance's jobs don't show.
	h = startServer(t, h.dbURL, "QUEUE_MAX_PER_ALLIANCE", "50", "QUEUE_MAX_TOTAL", "400", "WORKER_COUNT", "3")
	if got := retryAfter(a.memberToken()); got != 34 {
		t.Errorf("Retry-After of an alliance with 50 jobs, 3 workers = %d, want 34 (⌈33.3 s⌉)", got)
	}
	if got := retryAfter(b.memberToken()); got != 30 {
		t.Errorf("Retry-After of an alliance with 40 jobs, 3 workers = %d, want 30 (⌈26.7 s⌉ raised to 30 s)", got)
	}

	// A full server: every job on it is ahead.
	h = startServer(t, h.dbURL, "QUEUE_MAX_PER_ALLIANCE", "400", "QUEUE_MAX_TOTAL", "100", "WORKER_COUNT", "3")
	if got := retryAfter(b.memberToken()); got != 60 {
		t.Errorf("Retry-After of a server with 90 jobs, 3 workers = %d, want 60", got)
	}

	// At most 10 minutes.
	h = startServer(t, h.dbURL, "QUEUE_MAX_PER_ALLIANCE", "400", "QUEUE_MAX_TOTAL", "400")
	h.uploadMany(b.memberToken(), 211) // 301 in all
	h = startServer(t, h.dbURL, "QUEUE_MAX_PER_ALLIANCE", "400", "QUEUE_MAX_TOTAL", "310", "WORKER_COUNT", "1")
	if got := retryAfter(b.memberToken()); got != 600 {
		t.Errorf("Retry-After of a server with 301 jobs, 1 worker = %d, want 600 (602 s lowered to 10 min)", got)
	}
}

func TestParallelUploadsCantTogetherExceedACap(t *testing.T) {
	for _, tc := range []struct {
		name         string
		env          []string
		sameAlliance bool
	}{
		{"alliance", []string{"QUEUE_MAX_PER_ALLIANCE", "10"}, true},
		{"server", []string{"QUEUE_MAX_TOTAL", "10"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newHarness(t, tc.env...)
			const uploads, perUpload = 8, 3
			type prepared struct {
				token, contentType string
				body               []byte
			}
			var reqs []prepared
			shared := h.createAlliance("Shared")
			for i := range uploads {
				a := shared
				if !tc.sameAlliance {
					a = h.createAlliance(fmt.Sprintf("Alliance %d", i))
				}
				var files []uploadFile
				for j := range perUpload {
					files = append(files, pngFile(fmt.Sprintf("u%d-%d.png", i, j)))
				}
				body, contentType := multipartBody(t, files...)
				reqs = append(reqs, prepared{a.memberToken(), contentType, body})
			}

			statuses := make([]int, uploads)
			var wg sync.WaitGroup
			start := make(chan struct{})
			for i, req := range reqs {
				wg.Go(func() {
					<-start
					r := h.do(request{method: "POST", path: "/uploads", bearer: req.token,
						reader: bytes.NewReader(req.body), header: http.Header{"Content-Type": {req.contentType}}})
					statuses[i] = r.status
				})
			}
			close(start)
			wg.Wait()

			accepted := 0
			for i, s := range statuses {
				switch s {
				case http.StatusAccepted:
					accepted++
				case http.StatusTooManyRequests:
				default:
					t.Errorf("upload %d: status %d, want 202 or 429", i, s)
				}
			}
			if accepted != 10/perUpload {
				t.Errorf("%d uploads of %d files accepted under a cap of 10, want %d", accepted, perUpload, 10/perUpload)
			}
			if n := h.count("SELECT count(*) FROM observations"); n != accepted*perUpload {
				t.Errorf("%d observations, want %d: every upload is all or nothing", n, accepted*perUpload)
			}
			if files := h.mediaFiles(); len(files) != accepted*perUpload {
				t.Errorf("media folder holds %d files, want %d", len(files), accepted*perUpload)
			}
		})
	}
}

// equalSets reports whether a and b hold the same strings.
func equalSets(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	seen := map[string]int{}
	for _, s := range a {
		seen[s]++
	}
	for _, s := range b {
		seen[s]--
	}
	for _, n := range seen {
		if n != 0 {
			return false
		}
	}
	return true
}
