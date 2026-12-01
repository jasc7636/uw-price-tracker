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
