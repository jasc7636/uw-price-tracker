package app_test

import (
	"bytes"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

// media fetches an observation's media file with the extra headers.
func (h *harness) media(token, id string, header http.Header) response {
	h.t.Helper()
	return h.do(request{method: "GET", path: "/observations/" + id + "/media", bearer: token, header: header})
}

func TestMediaIsServedWithItsContentType(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	files := map[string]uploadFile{
		"image/png":       pngFile("shot.png"),
		"image/jpeg":      jpegFile("shot.jpg"),
		"image/webp":      webpFile("shot.webp"),
		"video/mp4":       video{brand: "isom", width: 888, height: 1920, seconds: 30}.file("rec.mp4"),
		"video/quicktime": video{brand: "qt  ", width: 888, height: 1920, seconds: 30}.file("rec.mov"),
	}
	for contentType, f := range files {
		id := h.uploadOne(token, f)
		r := h.media(token, id, nil)
		if r.status != 200 || r.header.Get("Content-Type") != contentType || !bytes.Equal(r.body, f.data) {
			t.Errorf("%s: status %d, Content-Type %q, %d bytes; want 200 with the uploaded %d bytes as %s",
				f.name, r.status, r.header.Get("Content-Type"), len(r.body), len(f.data), contentType)
		}
		if got := r.header.Get("Content-Length"); got != fmt.Sprint(len(f.data)) {
			t.Errorf("%s: Content-Length %q, want %d", f.name, got, len(f.data))
		}
		if r.header.Get("Accept-Ranges") != "bytes" {
			t.Errorf("%s: Accept-Ranges %q, want bytes", f.name, r.header.Get("Accept-Ranges"))
		}
		if r.header.Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("%s: X-Content-Type-Options %q, want nosniff", f.name, r.header.Get("X-Content-Type-Options"))
		}
	}
}

func TestMediaRangeRequests(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	f := video{brand: "isom", width: 888, height: 1920, seconds: 30}.file("rec.mp4")
	id := h.uploadOne(token, f)
	size := len(f.data)

	cases := []struct {
		rangeHeader  string
		from, to     int // inclusive
		contentRange string
	}{
		{"bytes=0-9", 0, 9, fmt.Sprintf("bytes 0-9/%d", size)},
		{"bytes=10-", 10, size - 1, fmt.Sprintf("bytes 10-%d/%d", size-1, size)},
		{"bytes=-16", size - 16, size - 1, fmt.Sprintf("bytes %d-%d/%d", size-16, size-1, size)},
		{fmt.Sprintf("bytes=5-%d", size+100), 5, size - 1, fmt.Sprintf("bytes 5-%d/%d", size-1, size)},
	}
	for _, c := range cases {
		r := h.media(token, id, http.Header{"Range": {c.rangeHeader}})
		if r.status != http.StatusPartialContent {
			t.Errorf("Range %s: status %d, want 206", c.rangeHeader, r.status)
			continue
		}
		if !bytes.Equal(r.body, f.data[c.from:c.to+1]) {
			t.Errorf("Range %s: %d bytes, want bytes %d to %d of the file", c.rangeHeader, len(r.body), c.from, c.to)
		}
		if got := r.header.Get("Content-Range"); got != c.contentRange {
			t.Errorf("Range %s: Content-Range %q, want %q", c.rangeHeader, got, c.contentRange)
		}
		if got := r.header.Get("Content-Type"); got != "video/mp4" {
			t.Errorf("Range %s: Content-Type %q, want video/mp4", c.rangeHeader, got)
		}
	}

	for _, invalid := range []string{fmt.Sprintf("bytes=%d-", size), fmt.Sprintf("bytes=%d-%d", size+10, size+20)} {
		r := h.media(token, id, http.Header{"Range": {invalid}})
		wantProblem(t, r, http.StatusRequestedRangeNotSatisfiable)
		if got := r.header.Get("Content-Range"); got != fmt.Sprintf("bytes */%d", size) {
			t.Errorf("Range %s: Content-Range %q, want bytes */%d", invalid, got, size)
		}
	}

	// Two ranges come as multipart/byteranges.
	r := h.media(token, id, http.Header{"Range": {"bytes=0-1,4-5"}})
	if r.status != http.StatusPartialContent || !bytes.Contains(r.body, f.data[4:6]) {
		t.Errorf("two ranges: status %d, want 206 holding both", r.status)
	}
}

func TestMediaConditionalRequests(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	id := h.uploadOne(token, pngFile("shot.png"))

	first := h.media(token, id, nil)
	etag, modified := first.header.Get("ETag"), first.header.Get("Last-Modified")
	if etag == "" || modified != "Mon, 30 Nov 2026 12:34:00 GMT" {
		t.Fatalf("ETag %q, Last-Modified %q; want an ETag and the upload time", etag, modified)
	}
	for _, header := range []http.Header{
		{"If-None-Match": {etag}},
		{"If-Modified-Since": {modified}},
	} {
		if r := h.media(token, id, header); r.status != http.StatusNotModified || len(r.body) != 0 {
			t.Errorf("%v: status %d with %d bytes, want 304 without a body", header, r.status, len(r.body))
		}
	}
	if r := h.media(token, id, http.Header{"If-None-Match": {`"something-else"`}}); r.status != 200 {
		t.Errorf("another ETag: status %d, want 200", r.status)
	}
	// If-Range with a stale ETag gives the whole file instead of the range.
	r := h.media(token, id, http.Header{"Range": {"bytes=0-9"}, "If-Range": {`"stale"`}})
	if r.status != 200 || !bytes.Equal(r.body, first.body) {
		t.Errorf("If-Range with a stale ETag: status %d, want 200 with the whole file", r.status)
	}
	r = h.media(token, id, http.Header{"Range": {"bytes=0-9"}, "If-Range": {etag}})
	if r.status != http.StatusPartialContent || len(r.body) != 10 {
		t.Errorf("If-Range with the ETag: status %d with %d bytes, want 206 with 10", r.status, len(r.body))
	}
}

func TestMediaWorksWithTheTokenInTheQuery(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	f := pngFile("shot.png")
	id := h.uploadOne(a.memberToken(), f)

	// As in <img src="/api/v1/observations/…/media?token=…">.
	for _, token := range []string{a.memberToken(), a.adminToken()} {
		r := h.do(request{method: "GET", path: "/observations/" + id + "/media?token=" + token})
		if r.status != 200 || !bytes.Equal(r.body, f.data) {
			t.Errorf("?token=: status %d, want 200 with the file", r.status)
		}
	}
	r := h.do(request{method: "GET", path: "/observations/" + id + "/media?token=uwm_unknown"})
	wantProblem(t, r, http.StatusUnauthorized)
	r = h.do(request{method: "GET", path: "/observations/" + id + "/media"})
	wantProblem(t, r, http.StatusUnauthorized)
}

func TestMediaOfAnotherAllianceOrWithoutItsFileIsNotFound(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("shot.png"))
	other := h.createAlliance("Someone Else")

	wantProblem(t, h.media(other.memberToken(), id, nil), http.StatusNotFound)
	wantProblem(t, h.media(a.memberToken(), "01JE5Q8M3XK2T4V7W9Y0Z1A2B3", nil), http.StatusNotFound)

	// Postgres decides what exists, but a file lost from the folder anyway
	// is still not found, never a server error.
	files := h.mediaFiles()
	if len(files) != 1 {
		t.Fatalf("media files = %v, want one", files)
	}
	if err := os.Remove(filepath.Join(h.mediaDir, filepath.FromSlash(files[0]))); err != nil {
		t.Fatal(err)
	}
	wantProblem(t, h.media(a.memberToken(), id, nil), http.StatusNotFound)
}

// frame fetches the picture of an observation's frame with the extra headers.
func (h *harness) frame(token, id, frameMs string, header http.Header) response {
	h.t.Helper()
	return h.do(request{method: "GET", path: "/observations/" + id + "/frames/" + frameMs, bearer: token, header: header})
}

// putPicture plays the worker: it puts a picture of the observation's frame
// in the media folder and returns the picture.
func (h *harness) putPicture(a createdAlliance, id string, frameMs int) []byte {
	h.t.Helper()
	data := jpegFile("").data
	path := filepath.Join(h.mediaDir, a.ID, fmt.Sprintf("%s_%dms.jpg", id, frameMs))
	if err := os.WriteFile(path, data, 0o640); err != nil {
		h.t.Fatal(err)
	}
	return data
}

func recordingFile(name string) uploadFile {
	return video{brand: "isom", width: 888, height: 1920, seconds: 30}.file(name)
}

func TestThePictureOfAFrameIsServed(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), recordingFile("rec.mp4"))
	first, second := h.putPicture(a, id, 0), h.putPicture(a, id, 4200)

	for _, c := range []struct {
		frameMs string
		picture []byte
	}{{"0", first}, {"4200", second}} {
		// As in <img src="/api/v1/observations/…/frames/4200?token=…">, and with the header.
		for _, token := range []string{a.memberToken(), a.adminToken()} {
			for _, r := range []response{
				h.frame(token, id, c.frameMs, nil),
				h.frame("", id, c.frameMs+"?token="+token, nil),
			} {
				if r.status != 200 || r.header.Get("Content-Type") != "image/jpeg" || !bytes.Equal(r.body, c.picture) {
					t.Errorf("frame %s: status %d, Content-Type %q, %d bytes; want 200 with the %d bytes of its JPEG",
						c.frameMs, r.status, r.header.Get("Content-Type"), len(r.body), len(c.picture))
				}
			}
		}
	}
	// The recording is still served as before.
	if r := h.media(a.memberToken(), id, http.Header{"Range": {"bytes=0-9"}}); r.status != http.StatusPartialContent {
		t.Errorf("a range of the recording: status %d, want 206", r.status)
	}
}

func TestAnUnchangedPictureIsNotSentAgain(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	id := h.uploadOne(token, recordingFile("rec.mp4"))
	h.putPicture(a, id, 4200)

	first := h.frame(token, id, "4200", nil)
	ofMedia := h.media(token, id, nil)
	for _, name := range []string{"Cache-Control", "X-Content-Type-Options"} {
		if got, want := first.header.Get(name), ofMedia.header.Get(name); got == "" || got != want {
			t.Errorf("%s = %q, want %q as for the recording", name, got, want)
		}
	}
	etag, modified := first.header.Get("ETag"), first.header.Get("Last-Modified")
	if etag == "" || modified == "" {
		t.Fatalf("ETag %q, Last-Modified %q; want both", etag, modified)
	}
	for _, header := range []http.Header{{"If-None-Match": {etag}}, {"If-Modified-Since": {modified}}} {
		if r := h.frame(token, id, "4200", header); r.status != http.StatusNotModified || len(r.body) != 0 {
			t.Errorf("%v: status %d with %d bytes, want 304 without a body", header, r.status, len(r.body))
		}
	}

	// A later attempt of the job replaced it, within the same second.
	replaced := h.putPicture(a, id, 4200)
	r := h.frame(token, id, "4200", http.Header{"If-None-Match": {etag}})
	if r.status != 200 || !bytes.Equal(r.body, replaced) {
		t.Errorf("another picture: status %d, want 200 with the new one", r.status)
	}
}

func TestAPictureThatIsNotThereIsNotFound(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	id := h.uploadOne(token, recordingFile("rec.mp4"))
	h.putPicture(a, id, 4200)
	screenshot := h.uploadOne(token, pngFile("shot.png"))
	h.putPicture(a, screenshot, 0) // never there, but it wouldn't be served either
	other := h.createAlliance("Someone Else")

	for name, r := range map[string]response{
		"another alliance's":       h.frame(other.memberToken(), id, "4200", nil),
		"an unknown observation's": h.frame(token, "01JE5Q8M3XK2T4V7W9Y0Z1A2B3", "4200", nil),
		"another time's":           h.frame(token, id, "4201", nil),
		"a negative time's":        h.frame(token, id, "-4200", nil),
		"a screenshot's":           h.frame(token, screenshot, "0", nil),
	} {
		t.Run(name, func(t *testing.T) { wantProblem(t, r, http.StatusNotFound) })
	}
	wantProblem(t, h.frame("", id, "4200", nil), http.StatusUnauthorized)
	wantProblem(t, h.frame("uwm_unknown", id, "4200", nil), http.StatusUnauthorized)
	for _, notANumber := range []string{"first", "4200ms", "4.2", "99999999999999999999"} {
		wantProblem(t, h.frame(token, id, notANumber, nil), http.StatusBadRequest)
	}

	// Lost from the folder.
	if err := os.Remove(filepath.Join(h.mediaDir, a.ID, id+"_4200ms.jpg")); err != nil {
		t.Fatal(err)
	}
	wantProblem(t, h.frame(token, id, "4200", nil), http.StatusNotFound)
}
