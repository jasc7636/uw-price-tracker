package app_test

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/oklog/ulid/v2"

	"uncharted-waters/server/internal/app"
)

// chunkedUpload is the response of POST /uploads/chunked.
type chunkedUpload struct {
	ID        string `json:"id"`
	ChunkSize int    `json:"chunk_size"`
	Chunks    int    `json:"chunks"`
}

// startChunked asks to upload f in chunks.
func (h *harness) startChunked(token string, f uploadFile) response {
	h.t.Helper()
	return h.do(request{method: "POST", path: "/uploads/chunked", bearer: token,
		body: map[string]any{"file": f.name, "size": len(f.data)}})
}

// mustStartChunked fails the test unless that works.
func (h *harness) mustStartChunked(token string, f uploadFile) chunkedUpload {
	h.t.Helper()
	r := h.startChunked(token, f)
	if r.status != http.StatusCreated {
		h.t.Fatalf("starting the upload of %s: status %d, body %s", f.name, r.status, r.body)
	}
	var u chunkedUpload
	r.json(h.t, &u)
	return u
}

// sendChunk sends data as the chunk with this number.
func (h *harness) sendChunk(token string, u chunkedUpload, number int, data []byte) response {
	h.t.Helper()
	return h.do(request{method: "PUT", path: fmt.Sprintf("/uploads/chunked/%s/chunks/%d", u.ID, number), bearer: token,
		reader: bytes.NewReader(data), header: http.Header{"Content-Type": {"application/octet-stream"}}})
}

// chunkOf is the part of f that the chunk with this number holds.
func (u chunkedUpload) chunkOf(f uploadFile, number int) []byte {
	return f.data[(number-1)*u.ChunkSize : min(number*u.ChunkSize, len(f.data))]
}

// mustSendChunks sends the chunks of f with these numbers, in this order, and
// fails the test unless each is taken.
func (h *harness) mustSendChunks(token string, u chunkedUpload, f uploadFile, numbers ...int) {
	h.t.Helper()
	for _, number := range numbers {
		if r := h.sendChunk(token, u, number, u.chunkOf(f, number)); r.status != http.StatusNoContent {
			h.t.Fatalf("sending chunk %d of %s: status %d, body %s", number, f.name, r.status, r.body)
		}
	}
}

func (h *harness) completeChunked(token string, u chunkedUpload) response {
	h.t.Helper()
	return h.do(request{method: "POST", path: "/uploads/chunked/" + u.ID + "/complete", bearer: token})
}

// mustCompleteChunked fails the test unless the file is accepted, and returns
// its entry of the answer and the edit token, if there is one.
func (h *harness) mustCompleteChunked(token string, u chunkedUpload) (uploadedFile, string) {
	h.t.Helper()
	r := h.completeChunked(token, u)
	if r.status != http.StatusAccepted {
		h.t.Fatalf("completing the upload: status %d, body %s", r.status, r.body)
	}
	var res uploadResult
	r.json(h.t, &res)
	if len(res.Observations) != 1 {
		h.t.Fatalf("completing the upload: response %s, want one file", r.body)
	}
	if res.EditToken == nil {
		return res.Observations[0], ""
	}
	return res.Observations[0], *res.EditToken
}

// recording is a small video of 358 bytes. Every call returns different content.
func recording(name string) uploadFile {
	return video{brand: "mp42", width: 888, height: 1920, seconds: 30}.file(name)
}

func TestAVideoSentInChunksIsTheSameAsOneSentWhole(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	rec := recording("Screen_Recording.mp4")
	start := startTime.Add(80 * time.Minute) // 13:54, before the reset at 14:00
	h.clock.Set(start)

	whole := h.getObservation(a.memberToken(), h.uploadOne(a.memberToken(), rec))

	u := h.mustStartChunked(b.memberToken(), rec)
	if !ulidPattern.MatchString(u.ID) || u.ChunkSize != 150 || len(rec.data) != 358 || u.Chunks != 3 {
		t.Fatalf("started %+v for %d bytes, want a ULID and 358 bytes in 3 chunks of 150", u, len(rec.data))
	}
	// It takes until the next price cycle. The upload counts from its start.
	h.clock.Set(start.Add(20 * time.Minute))
	for n := range u.Chunks {
		h.mustSendChunks(b.memberToken(), u, rec, n+1)
	}
	file, editToken := h.mustCompleteChunked(b.memberToken(), u)

	if file.File != rec.name || file.Kind != "video" || file.Status != "queued" || file.Error != nil ||
		file.Duplicate == nil || *file.Duplicate || file.Editable == nil || !*file.Editable || file.ID == u.ID {
		t.Errorf("answer = %+v, want a new, queued and editable video with an ID of its own", file)
	}
	h.clock.Set(start)
	got := h.getObservation(b.memberToken(), file.ID)
	got.ID, got.MediaURL = whole.ID, whole.MediaURL
	if !reflect.DeepEqual(got, whole) {
		t.Errorf("observation = %+v, want the same as when it is sent whole: %+v", got, whole)
	}
	m := h.media(b.memberToken(), file.ID, nil)
	if m.status != http.StatusOK || !bytes.Equal(m.body, rec.data) || m.header.Get("Content-Type") != "video/mp4" {
		t.Errorf("media: status %d, %d bytes of %s; want the recording", m.status, len(m.body), m.header.Get("Content-Type"))
	}
	if files := h.mediaFiles(); !slices.Contains(files, b.ID+"/"+file.ID+".mp4") || len(files) != 2 {
		t.Errorf("media folder holds %v, want only the two recordings", files)
	}

	w := h.worker()
	w.complete(w.mustClaim(), resultDoc())
	job := w.mustClaim()
	if job.ObservationID != file.ID || job.Kind != "video" {
		t.Errorf("job = %+v, want the video sent in chunks", job)
	}
	w.complete(job, resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))
	if o := h.mustPatch(editToken, file.ID, map[string]any{"captured_at": "2026-11-30T12:00:00Z"}); o.CapturedAt != "2026-11-30T12:00:00Z" {
		t.Errorf("captured_at = %s after a correction with the edit token", o.CapturedAt)
	}
	if r := h.do(request{method: "DELETE", path: "/observations/" + file.ID, bearer: editToken}); r.status != http.StatusNoContent {
		t.Errorf("deleting with the edit token: status %d, body %s", r.status, r.body)
	}
	if _, more := w.claim(); more {
		t.Error("there is a third job, want one for each upload")
	}
}

// startChunkedOfSize asks to start an upload of size bytes, without having them.
func (h *harness) startChunkedOfSize(token string, size int) response {
	return h.do(request{method: "POST", path: "/uploads/chunked", bearer: token, body: map[string]any{"file": "rec.mp4", "size": size}})
}

func TestTheChunkSizeIs50MBByDefault(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()

	for size, chunks := range map[int]int{1: 1, 50_000_000: 1, 50_000_001: 2, 500_000_000: 10} {
		r := h.startChunkedOfSize(token, size)
		var u chunkedUpload
		r.json(t, &u)
		if r.status != http.StatusCreated || u.ChunkSize != 50_000_000 || u.Chunks != chunks {
			t.Errorf("%d bytes: status %d, %+v; want 201 with %d chunks of 50 MB", size, r.status, u, chunks)
		}
	}
}

func TestAChunkMayNotBeLargerThanARequest(t *testing.T) {
	load := func(chunk, request string) error {
		vars := map[string]string{
			"DOMAIN": "uw.example", "MEMBER_TOKEN_KEY": testMemberTokenKey, "MEDIA_DIR": "media", "WORKER_DB_PASSWORD": testWorkerPassword,
			"UPLOAD_CHUNK_BYTES": chunk, "UPLOAD_MAX_REQUEST_BYTES": request,
		}
		_, err := app.LoadConfig(func(key string) string { return vars[key] })
		return err
	}

	for _, tc := range [][2]string{{"1001", "1000"}, {"", "49999999"}, {"100000001", ""}} {
		if err := load(tc[0], tc[1]); err == nil || !strings.Contains(err.Error(), "UPLOAD_CHUNK_BYTES") {
			t.Errorf("chunks of %q bytes in requests of %q: %v, want an error about UPLOAD_CHUNK_BYTES", tc[0], tc[1], err)
		}
	}
	for _, tc := range [][2]string{{"1000", "1000"}, {"", "50000000"}, {"", ""}} {
		if err := load(tc[0], tc[1]); err != nil {
			t.Errorf("chunks of %q bytes in requests of %q: %v, want no error", tc[0], tc[1], err)
		}
	}
}

func TestAFileOverTheLimitIsRefusedBeforeItIsSentInChunks(t *testing.T) {
	h := newHarness(t, "UPLOAD_MAX_FILE_BYTES", "4096", "QUEUE_MAX_PER_ALLIANCE", "1")
	token := h.createAlliance("Northern Traders").memberToken()
	h.uploadOne(token, pngFile("shot.png"))

	// Also with a full queue: waiting wouldn't help.
	p := wantProblem(t, h.startChunked(token, uploadFile{name: "rec.mp4", data: make([]byte, 4097)}), http.StatusRequestEntityTooLarge)
	if !strings.Contains(p.Detail, "4096") {
		t.Errorf("detail = %q, want the limit", p.Detail)
	}
	if m, _ := find(h.measurements()[uploadedFiles], labels{"outcome": "file_too_large"}); m.value != 1 {
		t.Errorf("%v files counted as too large, want 1", m.value)
	}
}

func TestAFileMayHave500MBByDefault(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()

	if r := h.startChunkedOfSize(token, 500_000_000); r.status != http.StatusCreated {
		t.Errorf("500 MB: status %d, want 201; body %s", r.status, r.body)
	}
	p := wantProblem(t, h.startChunkedOfSize(token, 500_000_001), http.StatusRequestEntityTooLarge)
	if !strings.Contains(p.Detail, " 500000000 ") {
		t.Errorf("detail = %q, want the default limit", p.Detail)
	}
}

func TestAFullQueueIsReportedBeforeAFileIsSentInChunks(t *testing.T) {
	h := newHarness(t, "QUEUE_MAX_PER_ALLIANCE", "2", "QUEUE_MAX_TOTAL", "3")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	rec := recording("rec.mp4")
	h.uploadMany(a.memberToken(), 2)

	p, retry := wantQueueFull(t, h.startChunked(a.memberToken(), rec))
	if !strings.Contains(p.Detail, "2") || retry != 30 {
		t.Errorf("detail = %q, Retry-After = %d; want the alliance's cap and 30", p.Detail, retry)
	}
	h.mustStartChunked(b.memberToken(), rec)
	h.uploadMany(b.memberToken(), 1)
	p, _ = wantQueueFull(t, h.startChunked(b.memberToken(), rec))
	wantServerBusy(t, p)
}

func TestAChunkedUploadNeedsAFileNameAndASize(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()

	for _, body := range []string{
		``, `null`, `{}`, `{"file": "rec.mp4"}`, `{"size": 5}`, `{"file": "", "size": 5}`, `{"file": "rec.mp4", "size": 0}`,
		`{"file": "rec.mp4", "size": -1}`, `{"file": "rec.mp4", "size": 1.5}`, `{"file": "rec\u0000.mp4", "size": 5}`,
		`{"file": "` + strings.Repeat("x", 256) + `", "size": 5}`,
	} {
		r := h.do(request{method: "POST", path: "/uploads/chunked", bearer: token, body: body})
		if r.status != http.StatusBadRequest {
			t.Errorf("%.40s: status %d, want 400; body %s", body, r.status, r.body)
		}
	}
	name := strings.Repeat("é", 251) + ".mp4"
	h.mustStartChunked(token, uploadFile{name: name, data: []byte("x")})
}

// wantStored checks that completing u stores exactly the bytes of f.
func (h *harness) wantStored(token string, u chunkedUpload, f uploadFile) {
	h.t.Helper()
	file, _ := h.mustCompleteChunked(token, u)
	if m := h.media(token, file.ID, nil); m.status != http.StatusOK || !bytes.Equal(m.body, f.data) {
		h.t.Errorf("media: status %d, %d bytes that aren't those of %s", m.status, len(m.body), f.name)
	}
}

func TestChunksMayComeInAnyOrderAndAgain(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.mustStartChunked(token, rec)

	h.mustSendChunks(token, u, rec, 3, 1, 3)
	// The last one sent counts.
	if r := h.sendChunk(token, u, 2, make([]byte, 150)); r.status != http.StatusNoContent {
		t.Fatalf("sending zeros as chunk 2: status %d, body %s", r.status, r.body)
	}
	h.mustSendChunks(token, u, rec, 2, 1)

	h.wantStored(token, u, rec)
}

func TestAChunkOfAnotherSizeOrNumberIsRefused(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4") // 150 + 150 + 58 bytes
	u := h.mustStartChunked(token, rec)
	h.mustSendChunks(token, u, rec, 1, 2, 3)

	for _, tc := range []struct{ number, size int }{{1, 149}, {1, 151}, {1, 0}, {3, 57}, {3, 59}, {3, 150}, {0, 150}, {4, 58}, {-1, 150}, {1 << 40, 150}} {
		p := wantProblem(t, h.sendChunk(token, u, tc.number, make([]byte, tc.size)), http.StatusBadRequest)
		if tc.number == 3 && !strings.Contains(p.Detail, "58") {
			t.Errorf("detail = %q, want the size of the chunk", p.Detail)
		}
	}
	// Without a declared length, reading stops soon after the chunk's size.
	endless := &countingReader{r: bytes.NewReader(make([]byte, 1<<20))}
	wantProblem(t, h.do(request{method: "PUT", path: "/uploads/chunked/" + u.ID + "/chunks/1", bearer: token, reader: endless}), http.StatusBadRequest)
	if endless.n > 100_000 {
		t.Errorf("read %d bytes of a chunk of 150", endless.n)
	}
	// With one, nothing is read.
	declared := &countingReader{r: bytes.NewReader(make([]byte, 151))}
	wantProblem(t, h.do(request{method: "PUT", path: "/uploads/chunked/" + u.ID + "/chunks/1", bearer: token, reader: declared, contentLength: 151}), http.StatusBadRequest)
	if declared.n != 0 {
		t.Errorf("read %d bytes of a chunk declared too large, want none", declared.n)
	}
	wantProblem(t, h.do(request{method: "PUT", path: "/uploads/chunked/" + u.ID + "/chunks/one", bearer: token, body: "x"}), http.StatusBadRequest)

	// None of them replaced a chunk.
	h.wantStored(token, u, rec)
}

func TestAChunkThatBreaksOffDoesntCount(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.mustStartChunked(token, rec)
	breakOff := func(number int) {
		t.Helper()
		r := h.do(request{method: "PUT", path: fmt.Sprintf("/uploads/chunked/%s/chunks/%d", u.ID, number), bearer: token,
			reader: &brokenReader{bytes.NewReader(make([]byte, 100))}, contentLength: int64(len(u.chunkOf(rec, number)))})
		wantProblem(t, r, http.StatusBadRequest)
	}
	h.mustSendChunks(token, u, rec, 1, 3)

	breakOff(1) // arrived before: still counts
	breakOff(2)

	p := wantProblem(t, h.completeChunked(token, u), http.StatusConflict)
	if len(p.Errors) != 1 || p.Errors[0].Pointer != "/chunks/2" {
		t.Errorf("errors = %+v, want only chunk 2 to be missing", p.Errors)
	}
	h.mustSendChunks(token, u, rec, 2)
	h.wantStored(token, u, rec)
	if files := h.mediaFiles(); len(files) != 1 {
		t.Errorf("media folder holds %v, want only the recording", files)
	}
}

// sendInChunks starts an upload of f and sends all its chunks.
func (h *harness) sendInChunks(token string, f uploadFile) chunkedUpload {
	h.t.Helper()
	u := h.mustStartChunked(token, f)
	for n := range u.Chunks {
		h.mustSendChunks(token, u, f, n+1)
	}
	return u
}

// wantEnded checks that the upload is unknown, for every operation.
func (h *harness) wantEnded(token string, u chunkedUpload) {
	h.t.Helper()
	wantProblem(h.t, h.sendChunk(token, u, 1, make([]byte, u.ChunkSize)), http.StatusNotFound)
	wantProblem(h.t, h.completeChunked(token, u), http.StatusNotFound)
}

func TestCompletingNamesTheMissingChunks(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "50")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.mustStartChunked(token, rec) // 8 chunks
	h.mustSendChunks(token, u, rec, 7, 1, 2, 4)

	p := wantProblem(t, h.completeChunked(token, u), http.StatusConflict)

	var pointers []string
	for _, e := range p.Errors {
		pointers = append(pointers, e.Pointer)
	}
	if want := []string{"/chunks/3", "/chunks/5", "/chunks/6", "/chunks/8"}; !slices.Equal(pointers, want) || !strings.Contains(p.Detail, "3, 5, 6, 8") {
		t.Errorf("detail %q, pointers %v; want the chunks %v", p.Detail, pointers, want)
	}
	h.mustSendChunks(token, u, rec, 3, 5, 6, 8)
	h.wantStored(token, u, rec)
}

func TestAFullQueueKeepsTheChunks(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150", "QUEUE_MAX_PER_ALLIANCE", "2")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.sendInChunks(token, rec)
	h.uploadMany(token, 2) // the queue fills up meanwhile

	for range 2 {
		p, retry := wantQueueFull(t, h.completeChunked(token, u))
		if !strings.Contains(p.Detail, "2") || retry != 30 {
			t.Errorf("detail = %q, Retry-After = %d; want the alliance's cap and 30", p.Detail, retry)
		}
	}
	if n := h.count("SELECT count(*) FROM observations"); n != 2 {
		t.Errorf("%d observations, want the 2 queued", n)
	}

	w := h.worker()
	w.complete(w.mustClaim(), resultDoc())
	h.wantStored(token, u, rec)
}

func TestAFileSentInChunksIsCheckedLikeAnyOther(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150", "UPLOAD_MAX_DIMENSION", "1920")
	token := h.createAlliance("Northern Traders").memberToken()
	text := uploadFile{name: "notes.mp4", data: bytes.Repeat([]byte("hello "), 50)}

	for _, f := range []uploadFile{
		text,
		{name: "cut.mp4", data: recording("x").data[:40]},
		video{brand: "isom", width: 888, height: 1920, seconds: 181}.file("long.mp4"),
		video{brand: "isom", width: 1080, height: 2340, seconds: 10}.file("large.mp4"),
		video{brand: "isom", seconds: 10, noVideoTrack: true}.file("sound.mp4"),
	} {
		whole := h.upload(token, f)
		u := h.sendInChunks(token, f)
		inChunks := h.completeChunked(token, u)
		if whole.status < 400 || inChunks.status != whole.status || !bytes.Equal(inChunks.body, whole.body) {
			t.Errorf("%s in chunks: status %d, body %s; want the same as when it is sent whole: %d, %s",
				f.name, inChunks.status, inChunks.body, whole.status, whole.body)
		}
		h.wantEnded(token, u)
	}
	if files := h.mediaFiles(); len(files) != 0 {
		t.Errorf("media folder holds %v after refused files, want nothing", files)
	}

	// It doesn't have to be a video.
	shot := pngFile("shot.png")
	h.wantStored(token, h.sendInChunks(token, shot), shot)
}

func TestAFileSentInChunksCanBeADuplicate(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	id := h.uploadOne(token, rec)
	u := h.sendInChunks(token, uploadFile{name: "copy.mp4", data: rec.data})

	file, editToken := h.mustCompleteChunked(token, u)

	if file.ID != id || file.File != "copy.mp4" || file.Duplicate == nil || !*file.Duplicate || editToken != "" {
		t.Errorf("answer = %+v with the edit token %q, want a duplicate of %s without one", file, editToken, id)
	}
	h.wantEnded(token, u)
	if files := h.mediaFiles(); len(files) != 1 {
		t.Errorf("media folder holds %v, want only the first upload's file", files)
	}
}

// wantOneOf checks that there is one observation with one job and one media
// file, however often the upload was completed.
func (h *harness) wantOneOf(f uploadFile) {
	h.t.Helper()
	if observations, jobs := h.count("SELECT count(*) FROM observations"), h.count("SELECT count(*) FROM jobs"); observations != 1 || jobs != 1 {
		h.t.Errorf("%d observations and %d jobs of %s, want one of each", observations, jobs, f.name)
	}
	if files := h.mediaFiles(); len(files) != 1 {
		h.t.Errorf("media folder holds %v, want only %s", files, f.name)
	}
}

func TestCompletingAgainGivesTheSameObservationWithANewEditToken(t *testing.T) {
	// The upload itself fills the queue.
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150", "QUEUE_MAX_PER_ALLIANCE", "1")
	a := h.createAlliance("Northern Traders")
	rec := recording("rec.mp4")
	u := h.sendInChunks(a.memberToken(), rec)
	first, firstToken := h.mustCompleteChunked(a.memberToken(), u)

	again, secondToken := h.mustCompleteChunked(a.adminToken(), u)

	if !reflect.DeepEqual(again, first) {
		t.Errorf("second answer = %+v, want the first one: %+v", again, first)
	}
	if secondToken == "" || secondToken == firstToken {
		t.Errorf("edit tokens %q and then %q, want a new one", firstToken, secondToken)
	}
	h.wantOneOf(rec)
	if m, _ := find(h.measurements()[uploadedFiles], labels{"outcome": "accepted"}); m.value != 1 {
		t.Errorf("%v files counted as accepted, want 1", m.value)
	}

	// The answer has the status of now, and the upload can still be edited.
	w := h.worker()
	w.complete(w.mustClaim(), resultDoc())
	third, thirdToken := h.mustCompleteChunked(a.memberToken(), u)
	if third.ID != first.ID || third.Status != "done" {
		t.Errorf("third answer = %+v, want %s, done", third, first.ID)
	}
	change := map[string]any{"captured_at": "2026-11-30T12:00:00Z"}
	for _, old := range []string{firstToken, secondToken} {
		wantProblem(t, h.do(request{method: "PATCH", path: "/observations/" + first.ID, bearer: old, body: change}), http.StatusUnauthorized)
	}
	h.mustPatch(thirdToken, first.ID, change)
}

func TestACompletedUploadTakesNoMoreChunks(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	rec := recording("rec.mp4")
	u := h.sendInChunks(a.memberToken(), rec)
	h.mustCompleteChunked(a.memberToken(), u)

	wantProblem(t, h.sendChunk(a.memberToken(), u, 1, u.chunkOf(rec, 1)), http.StatusNotFound)
	wantProblem(t, h.completeChunked(b.memberToken(), u), http.StatusNotFound)

	h.mustCompleteChunked(a.memberToken(), u)
	h.wantOneOf(rec)
}

func TestDiscardingACompletedUploadDeletesItsObservation(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	for _, processed := range []bool{false, true} {
		rec := recording("rec.mp4")
		u := h.sendInChunks(a.memberToken(), rec)
		file, editToken := h.mustCompleteChunked(a.memberToken(), u)
		if processed {
			w := h.worker()
			w.complete(w.mustClaim(), resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))
		}
		wantProblem(t, h.discardChunked(b.adminToken(), u), http.StatusNotFound)
		wantProblem(t, h.discardChunked(editToken, u), http.StatusForbidden)
		h.getObservation(a.memberToken(), file.ID)

		if r := h.discardChunked(a.memberToken(), u); r.status != http.StatusNoContent {
			t.Fatalf("discarding: status %d, body %s; want 204", r.status, r.body)
		}

		wantProblem(t, h.do(request{method: "GET", path: "/observations/" + file.ID, bearer: a.memberToken()}), http.StatusNotFound)
		wantProblem(t, h.do(request{method: "DELETE", path: "/observations/" + file.ID, bearer: editToken}), http.StatusUnauthorized)
		if jobs, files := h.count("SELECT count(*) FROM jobs"), h.mediaFiles(); jobs != 0 || len(files) != 0 {
			t.Errorf("%d jobs and the media files %v are left, want none", jobs, files)
		}
		h.wantEnded(a.memberToken(), u)
		wantProblem(t, h.discardChunked(a.memberToken(), u), http.StatusNotFound)
	}
}

func TestAnExpiredUploadKeepsItsObservationWhenItIsDiscarded(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.sendInChunks(token, rec)
	h.mustCompleteChunked(token, u)
	h.after(30 * time.Minute)

	wantProblem(t, h.discardChunked(token, u), http.StatusNotFound)

	h.wantOneOf(rec)
}

func TestCompletingCanBeRepeatedUntilTheUploadExpires(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	rec := recording("rec.mp4")
	u := h.sendInChunks(token, rec)
	h.after(10 * time.Minute)
	first, _ := h.mustCompleteChunked(token, u)
	// Left over when the server stops right after it has accepted the file.
	h.writeMediaFile(a.ID+"/"+u.ID+"/1.part", h.clock.Now())

	h.after(30*time.Minute - time.Second)
	h.cleanUp()
	h.wantOneOf(rec)
	if again, _ := h.mustCompleteChunked(token, u); again.ID != first.ID {
		t.Errorf("observation %s, want %s again", again.ID, first.ID)
	}
	h.after(30 * time.Minute) // after the last chunk, not after completing
	h.wantEnded(token, u)
	h.cleanUp()
	h.wantEnded(token, u)
	h.wantOneOf(rec)
}

func TestCompletingAgainAfterARestartOrADeletion(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.sendInChunks(token, rec)
	first, _ := h.mustCompleteChunked(token, u)

	h = startServer(t, h.dbURL, "MEDIA_DIR", h.mediaDir)
	again, editToken := h.mustCompleteChunked(token, u)
	if again.ID != first.ID {
		t.Errorf("observation %s after a restart, want %s", again.ID, first.ID)
	}

	// A deleted observation doesn't come back.
	if r := h.do(request{method: "DELETE", path: "/observations/" + first.ID, bearer: editToken}); r.status != http.StatusNoContent {
		t.Fatalf("deleting with the edit token: status %d, body %s", r.status, r.body)
	}
	h.wantEnded(token, u)
	if files := h.mediaFiles(); len(files) != 0 {
		t.Errorf("media folder holds %v, want nothing", files)
	}
}

func TestAClientThatIsGoneBeforeTheAnswerCanCompleteAgain(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	a := h.createAlliance("Northern Traders")
	rec := recording("rec.mp4")
	u := h.sendInChunks(a.memberToken(), rec)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	conn := connect(t, h.dbURL)
	// Storing the observation waits for the alliance's row.
	if _, err := conn.Exec(ctx, "BEGIN; SELECT FROM alliances FOR UPDATE"); err != nil {
		t.Fatal(err)
	}
	client, disconnect := context.WithCancel(ctx)
	answered := make(chan struct{})
	go func() {
		defer close(answered)
		h.do(request{method: "POST", path: "/uploads/chunked/" + u.ID + "/complete", bearer: a.memberToken(), ctx: client})
	}()
	h.waitForBlockedQuery(ctx)
	disconnect()
	if _, err := conn.Exec(ctx, "COMMIT"); err != nil {
		t.Fatal(err)
	}
	<-answered

	// Stopping in the middle could delete the file of a stored observation.
	h.wantOneOf(rec)
	file, editToken := h.mustCompleteChunked(a.memberToken(), u)
	if file.Editable == nil || !*file.Editable || editToken == "" {
		t.Errorf("answer = %+v with the edit token %q, want an editable upload", file, editToken)
	}
	if m := h.media(a.memberToken(), file.ID, nil); !bytes.Equal(m.body, rec.data) {
		t.Errorf("media: status %d, %d bytes that aren't those of the recording", m.status, len(m.body))
	}
	h.wantOneOf(rec)
}

func TestCompletingInParallelMakesOneObservation(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.sendInChunks(token, rec)

	answers := make([]response, 8)
	var wg sync.WaitGroup
	for i := range answers {
		wg.Go(func() { answers[i] = h.completeChunked(token, u) })
	}
	wg.Wait()

	ids, working := map[string]bool{}, 0
	for _, r := range answers {
		if r.status != http.StatusAccepted {
			t.Fatalf("status %d, body %s; want 202", r.status, r.body)
		}
		var res uploadResult
		r.json(t, &res)
		ids[res.Observations[0].ID] = true
		// Still in the queue: a working token gets as far as the 409.
		p := h.do(request{method: "PATCH", path: "/observations/" + res.Observations[0].ID, bearer: *res.EditToken,
			body: map[string]any{"captured_at": "2026-11-30T12:00:00Z"}})
		if p.status == http.StatusConflict {
			working++
		}
	}
	if len(ids) != 1 || working != 1 {
		t.Errorf("observations %v and %d working edit tokens, want one of each", ids, working)
	}
	h.wantOneOf(rec)
}

func TestAnyTokenOfTheAllianceGoesOnWithAChunkedUpload(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	_, editToken := h.processEditable(a.memberToken(), resultDoc())
	rec := recording("rec.mp4")
	u := h.mustStartChunked(a.memberToken(), rec)
	h.mustSendChunks(a.adminToken(), u, rec, 1)

	// Another alliance's upload looks like one that doesn't exist.
	unknown := chunkedUpload{ID: "01JE5Q8M3XK2T4V7W9Y0Z1A2B3", ChunkSize: 150}
	for _, token := range []string{b.memberToken(), b.adminToken()} {
		for name, call := range map[string]func(chunkedUpload) response{
			"chunk":    func(u chunkedUpload) response { return h.sendChunk(token, u, 2, u.chunkOf(rec, 2)) },
			"complete": func(u chunkedUpload) response { return h.completeChunked(token, u) },
		} {
			theirs, none := call(u), call(unknown)
			wantProblem(t, none, http.StatusNotFound)
			if theirs.status != none.status || !bytes.Equal(theirs.body, none.body) {
				t.Errorf("%s: status %d, body %s; want the same as for an unknown ID: %d, %s", name, theirs.status, theirs.body, none.status, none.body)
			}
		}
	}
	for _, r := range []response{
		h.startChunked(editToken, rec), h.sendChunk(editToken, u, 2, u.chunkOf(rec, 2)), h.completeChunked(editToken, u),
	} {
		wantProblem(t, r, http.StatusForbidden)
	}

	// The links may be replaced meanwhile.
	var links struct {
		MemberURL string `json:"member_url"`
	}
	h.rotate(a.adminToken()).json(t, &links)
	h.mustSendChunks(fragment(links.MemberURL), u, rec, 2, 3)
	h.wantStored(fragment(links.MemberURL), u, rec)
}

func TestARestartedServerGoesOnWithAChunkedUpload(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	token := h.createAlliance("Northern Traders").memberToken()
	rec := recording("rec.mp4")
	u := h.mustStartChunked(token, rec)
	h.mustSendChunks(token, u, rec, 1)

	// Also when the setting has changed: the client goes by the first answer.
	h = startServer(t, h.dbURL, "UPLOAD_CHUNK_BYTES", "100", "MEDIA_DIR", h.mediaDir)
	h.clock.Set(startTime.Add(10 * time.Minute))
	h.mustSendChunks(token, u, rec, 2, 3)

	file, _ := h.mustCompleteChunked(token, u)
	if o := h.getObservation(token, file.ID); o.UploadedAt != "2026-11-30T12:34:00Z" {
		t.Errorf("uploaded_at = %s, want the start, before the restart", o.UploadedAt)
	}
	if m := h.media(token, file.ID, nil); !bytes.Equal(m.body, rec.data) {
		t.Errorf("media: status %d, %d bytes that aren't those of the recording", m.status, len(m.body))
	}
}

func TestTheCleanupSparesTheChunksOfAnUnfinishedUpload(t *testing.T) {
	h := newHarness(t, "UPLOAD_CHUNK_BYTES", "150")
	a := h.createAlliance("Northern Traders")
	b := h.createAlliance("Southern Traders")
	rec := recording("rec.mp4")
	u := h.mustStartChunked(a.memberToken(), rec)
	h.mustSendChunks(a.memberToken(), u, rec, 1, 2)
	// Chunks left over: their upload has ended, or was never known.
	old := h.clock.Now().Add(-61 * time.Minute)
	for _, chunk := range h.mediaFiles() {
		h.touchMediaFile(chunk, old)
		h.writeMediaFile(strings.Replace(chunk, u.ID, ulid.Make().String(), 1), old)
	}
	h.writeMediaFile(b.ID+"/"+ulid.Make().String()+"/1.part", h.clock.Now()) // no age protects them

	h.cleanUp()

	if files := h.mediaFiles(); len(files) != 2 {
		t.Errorf("after the cleanup the media folder holds %v, want the 2 chunks", files)
	}
	h.mustSendChunks(a.memberToken(), u, rec, 3)
	h.wantStored(a.memberToken(), u, rec)
}
