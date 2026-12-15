// Package webapp serves the built web app (../frontend, built by Vite): its
// files, and its index.html for every path without a file, so that the app's
// own routes (/uploads, /market, …) work when loaded or reloaded directly.
// A missing file under assets/ is a 404 instead: it is a file of another
// build, which the index can't stand in for.
//
// The files are read into memory once, at startup; a deploy builds a new
// image. Nothing outside the folder can be served.
package webapp

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
)

// hashedDir is the folder Vite writes its assets to, each with a hash of its
// content in its name: a changed file gets a new name, so these may be
// cached for good.
const hashedDir = "assets/"

const (
	cacheForever = "public, max-age=31536000, immutable"
	// revalidate lets browsers keep a file but check it with its ETag before
	// each use, so a deploy takes effect on the next load.
	revalidate = "no-cache"
)

// contentTypes are the types of the files a Vite build holds. They take
// precedence over the system's MIME database, which differs between hosts
// (the Windows registry, a distroless image without /etc/mime.types).
var contentTypes = map[string]string{
	".html":        "text/html; charset=utf-8",
	".js":          "text/javascript; charset=utf-8",
	".mjs":         "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".json":        "application/json",
	".map":         "application/json",
	".webmanifest": "application/manifest+json",
	".txt":         "text/plain; charset=utf-8",
	".svg":         "image/svg+xml",
	".png":         "image/png",
	".jpg":         "image/jpeg",
	".jpeg":        "image/jpeg",
	".webp":        "image/webp",
	".avif":        "image/avif",
	".gif":         "image/gif",
	".ico":         "image/x-icon",
	".woff":        "font/woff",
	".woff2":       "font/woff2",
	".ttf":         "font/ttf",
	".otf":         "font/otf",
	".wasm":        "application/wasm",
}

type file struct {
	content      []byte
	contentType  string
	etag         string
	cacheControl string
}

// handler serves the files of one build.
type handler struct {
	files map[string]*file // by path relative to the folder, with slashes
	index *file
}

// New reads the built web app in dir and returns its handler. dir must hold
// index.html.
func New(dir string) (http.Handler, error) {
	root := os.DirFS(dir)
	h := &handler{files: map[string]*file{}}
	err := fs.WalkDir(root, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		// Only regular files: a symlink could point out of the folder.
		if !d.Type().IsRegular() {
			return nil
		}
		content, err := fs.ReadFile(root, name)
		if err != nil {
			return err
		}
		h.files[name] = newFile(name, content)
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("web app: reading WEB_DIR %s: %w", dir, err)
	}
	h.index = h.files["index.html"]
	if h.index == nil {
		return nil, fmt.Errorf("web app: WEB_DIR %s has no index.html; build the app (cd frontend && npm run build) and point WEB_DIR at its dist folder", dir)
	}
	return h, nil
}

func newFile(name string, content []byte) *file {
	sum := sha256.Sum256(content)
	f := &file{
		content:      content,
		contentType:  contentType(name),
		etag:         `"` + base64.RawURLEncoding.EncodeToString(sum[:]) + `"`,
		cacheControl: revalidate,
	}
	if strings.HasPrefix(name, hashedDir) {
		f.cacheControl = cacheForever
	}
	return f
}

func contentType(name string) string {
	ext := strings.ToLower(path.Ext(name))
	if t, ok := contentTypes[ext]; ok {
		return t
	}
	if t := mime.TypeByExtension(ext); t != "" {
		return t
	}
	return "application/octet-stream"
}

// ServeHTTP serves the file at the request's path, or else the index.
func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return
	}
	f := h.lookup(r.URL.Path)
	if f == nil {
		// Not cached: the next deploy may add the file.
		w.Header().Set("Cache-Control", revalidate)
		http.NotFound(w, r)
		return
	}
	header := w.Header()
	header.Set("Content-Type", f.contentType)
	header.Set("Cache-Control", f.cacheControl)
	header.Set("ETag", f.etag)
	header.Set("X-Content-Type-Options", "nosniff")
	// A zero modification time: ServeContent sends no Last-Modified and
	// checks the ETag only.
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(f.content))
}

// lookup finds the file at urlPath, or else the index; nil for a missing
// file under assets/.
func (h *handler) lookup(urlPath string) *file {
	name := strings.TrimPrefix(path.Clean("/"+urlPath), "/")
	if f, ok := h.files[name]; ok {
		return f
	}
	if strings.HasPrefix(name, hashedDir) {
		return nil
	}
	return h.index
}
