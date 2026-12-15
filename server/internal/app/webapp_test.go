package app_test

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A built web app as Vite lays it out: the index, and hashed files under
// assets/.
const (
	webIndex = `<!doctype html><html><head><script type="module" src="/assets/index-B1x2Y3z4.js"></script></head><body><div id="root"></div></body></html>`
	webJS    = `console.log("app")`
	webCSS   = `body{margin:0}`
	webSVG   = `<svg xmlns="http://www.w3.org/2000/svg"/>`
	webFont  = "wOF2 font bytes"
)

const immutable = "public, max-age=31536000, immutable"

// writeWebApp writes a built web app into a new folder and returns it. A
// file next to the folder stands for everything else on the disk.
func writeWebApp(t *testing.T) string {
	t.Helper()
	parent := t.TempDir()
	dir := filepath.Join(parent, "web")
	files := map[string]string{
		"index.html":                       webIndex,
		"assets/index-B1x2Y3z4.js":         webJS,
		"assets/index-C5d6E7f8.css":        webCSS,
		"assets/paper-KKfOSAQA.svg":        webSVG,
		"assets/garamond-latin-Ab12.woff2": webFont,
		"robots.txt":                       "User-agent: *\n",
	}
	for name, content := range files {
		path := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(parent, "secret.txt"), []byte("secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

// fetch sends a request for target as is, not below /api/v1.
func (h *harness) fetch(method, target string, header http.Header) response {
	h.t.Helper()
	req := httptest.NewRequest(method, target, nil)
	maps.Copy(req.Header, header)
	rec := httptest.NewRecorder()
	h.handler.ServeHTTP(rec, req)
	return response{status: rec.Code, header: rec.Header(), body: rec.Body.Bytes()}
}

func newWebHarness(t *testing.T) *harness {
	t.Helper()
	return newHarness(t, "WEB_DIR", writeWebApp(t))
}

// wantIndex checks that r is the app's index, which browsers must check
// again before every use, so that a deploy takes effect on the next load.
func wantIndex(t *testing.T, r response) {
	t.Helper()
	if r.status != http.StatusOK {
		t.Fatalf("status = %d, want 200; body %s", r.status, r.body)
	}
	if string(r.body) != webIndex {
		t.Errorf("body = %q, want the index", r.body)
	}
	if ct := r.header.Get("Content-Type"); ct != "text/html; charset=utf-8" {
		t.Errorf("Content-Type = %q, want text/html; charset=utf-8", ct)
	}
	if cc := r.header.Get("Cache-Control"); cc != "no-cache" {
		t.Errorf("Cache-Control = %q, want no-cache", cc)
	}
	if r.header.Get("ETag") == "" {
		t.Error("no ETag, so the browser can't revalidate the index cheaply")
	}
}

func TestWebAppIndexAtRoot(t *testing.T) {
	h := newWebHarness(t)
	wantIndex(t, h.fetch("GET", "/", nil))
	wantIndex(t, h.fetch("GET", "/index.html", nil))
}

func TestWebAppDeepLinksGetTheIndex(t *testing.T) {
	h := newWebHarness(t)
	for _, target := range []string{
		"/uploads",
		"/uploads/0f8e2c1a-7d3b-4e5f-9a6b-1c2d3e4f5a6b",
		"/market?city=Lisbon",
		"/assets",        // a folder, not a file
		"/assets/",       // likewise
		"/../secret.txt", // outside the app's folder
		"/apiary",        // not under /api/
	} {
		t.Run(target, func(t *testing.T) {
			wantIndex(t, h.fetch("GET", target, nil))
		})
	}
}

// A file of an earlier build is gone after a deploy. A tab still running
// that build gets a 404 for it, not the index as a script.
func TestWebAppMissingAssetsAreNotFound(t *testing.T) {
	h := newWebHarness(t)
	for _, target := range []string{"/assets/gone-1234.js", "/assets/fonts/gone-1234.woff2"} {
		t.Run(target, func(t *testing.T) {
			r := h.fetch("GET", target, nil)
			if r.status != http.StatusNotFound {
				t.Fatalf("status = %d, want 404; body %q", r.status, r.body)
			}
			if string(r.body) == webIndex {
				t.Error("the body is the index")
			}
			if cc := r.header.Get("Cache-Control"); cc != "no-cache" {
				t.Errorf("Cache-Control = %q, want no-cache: the next deploy may add the file", cc)
			}
		})
	}
}

func TestWebAppAssetsHaveTheirContentTypesAndAreCachedForever(t *testing.T) {
	h := newWebHarness(t)
	for _, tc := range []struct {
		target, body, contentType string
	}{
		{"/assets/index-B1x2Y3z4.js", webJS, "text/javascript; charset=utf-8"},
		{"/assets/index-C5d6E7f8.css", webCSS, "text/css; charset=utf-8"},
		{"/assets/paper-KKfOSAQA.svg", webSVG, "image/svg+xml"},
		{"/assets/garamond-latin-Ab12.woff2", webFont, "font/woff2"},
	} {
		t.Run(tc.target, func(t *testing.T) {
			r := h.fetch("GET", tc.target, nil)
			if r.status != http.StatusOK || string(r.body) != tc.body {
				t.Fatalf("status %d, body %q; want 200 with %q", r.status, r.body, tc.body)
			}
			if ct := r.header.Get("Content-Type"); ct != tc.contentType {
				t.Errorf("Content-Type = %q, want %q", ct, tc.contentType)
			}
			if cc := r.header.Get("Cache-Control"); cc != immutable {
				t.Errorf("Cache-Control = %q, want %q", cc, immutable)
			}
			if nosniff := r.header.Get("X-Content-Type-Options"); nosniff != "nosniff" {
				t.Errorf("X-Content-Type-Options = %q, want nosniff", nosniff)
			}
		})
	}
}

// Files outside assets/ have no hash in their name, so a deploy may change
// them under the same name.
func TestWebAppUnhashedFilesAreRevalidated(t *testing.T) {
	h := newWebHarness(t)
	r := h.fetch("GET", "/robots.txt", nil)
	if r.status != http.StatusOK || string(r.body) != "User-agent: *\n" {
		t.Fatalf("status %d, body %q", r.status, r.body)
	}
	if ct := r.header.Get("Content-Type"); ct != "text/plain; charset=utf-8" {
		t.Errorf("Content-Type = %q, want text/plain; charset=utf-8", ct)
	}
	if cc := r.header.Get("Cache-Control"); cc != "no-cache" {
		t.Errorf("Cache-Control = %q, want no-cache", cc)
	}
}

func TestWebAppIndexRevalidates(t *testing.T) {
	h := newWebHarness(t)
	etag := h.fetch("GET", "/uploads", nil).header.Get("ETag")
	r := h.fetch("GET", "/market", http.Header{"If-None-Match": {etag}})
	if r.status != http.StatusNotModified {
		t.Errorf("status = %d, want 304 for the index's own ETag", r.status)
	}
}

func TestWebAppHeadAndOtherMethods(t *testing.T) {
	h := newWebHarness(t)
	head := h.fetch("HEAD", "/uploads", nil)
	if head.status != http.StatusOK || head.header.Get("Content-Type") != "text/html; charset=utf-8" {
		t.Errorf("HEAD: status %d, Content-Type %q", head.status, head.header.Get("Content-Type"))
	}
	post := h.fetch("POST", "/uploads", nil)
	if post.status != http.StatusMethodNotAllowed {
		t.Fatalf("POST: status = %d, want 405", post.status)
	}
	if allow := post.header.Get("Allow"); allow != "GET, HEAD" {
		t.Errorf("Allow = %q, want GET, HEAD", allow)
	}
}

// Paths under /api/ are the API's, also those that match no operation.
func TestWebAppLeavesTheAPIAlone(t *testing.T) {
	h := newWebHarness(t)
	for _, target := range []string{"/api/v1/nope", "/api/v1/", "/api/v2/alliances", "/api/", "/api"} {
		t.Run(target, func(t *testing.T) {
			wantProblem(t, h.fetch("GET", target, nil), http.StatusNotFound)
		})
	}
	// An operation of the contract still answers as before.
	wantProblem(t, h.fetch("GET", "/api/v1/alliances", nil), http.StatusUnauthorized)
	a := h.createAlliance("Web")
	r := h.do(request{method: "GET", path: "/alliances", bearer: a.memberToken()})
	if r.status != http.StatusOK {
		t.Errorf("GET /alliances: status %d, body %s", r.status, r.body)
	}
}

// Without WEB_DIR the server serves the API only.
func TestWithoutWebAppOnlyTheAPIIsServed(t *testing.T) {
	h := newHarness(t)
	wantProblem(t, h.fetch("GET", "/", nil), http.StatusNotFound)
	wantProblem(t, h.fetch("GET", "/uploads", nil), http.StatusNotFound)
}

func TestWebAppWithoutIndexStopsTheServer(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "app.js"), []byte(webJS), 0o644); err != nil {
		t.Fatal(err)
	}
	for name, webDir := range map[string]string{
		"no index":       dir,
		"missing folder": filepath.Join(dir, "missing"),
	} {
		t.Run(name, func(t *testing.T) {
			err := tryStart(t, "WEB_DIR", webDir)
			if err == nil {
				t.Fatal("the server started without the web app's index")
			}
			if !strings.Contains(err.Error(), "WEB_DIR") {
				t.Errorf("error = %v, want it to name WEB_DIR", err)
			}
		})
	}
}
