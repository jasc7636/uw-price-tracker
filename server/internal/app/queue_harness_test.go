package app_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"maps"
	"mime/multipart"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/santhosh-tekuri/jsonschema/v6"
)

// uploadFile is one file of a multipart upload.
type uploadFile struct {
	name string
	data []byte
}

// pngFile is a small PNG image. Every call returns different content.
func pngFile(name string) uploadFile {
	var buf bytes.Buffer
	if err := png.Encode(&buf, noise()); err != nil {
		panic(err)
	}
	return uploadFile{name: name, data: buf.Bytes()}
}

// jpegFile is a small JPEG image. Every call returns different content.
func jpegFile(name string) uploadFile {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, noise(), nil); err != nil {
		panic(err)
	}
	return uploadFile{name: name, data: buf.Bytes()}
}

// webpFile is a small WebP image header. Every call returns different
// content.
func webpFile(name string) uploadFile {
	return webpImage(name, 8, 8, nil)
}

func noise() image.Image {
	img := image.NewRGBA(image.Rect(0, 0, 8, 8))
	b := randomBytes(8 * 8 * 3)
	for i := range 64 {
		img.Set(i%8, i/8, color.RGBA{b[3*i], b[3*i+1], b[3*i+2], 255})
	}
	return img
}

func randomBytes(n int) []byte {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return b
}

// multipartBody returns the files as a multipart/form-data body, each in a
// part named "files".
func multipartBody(t *testing.T, files ...uploadFile) ([]byte, string) {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	for _, f := range files {
		part, err := w.CreateFormFile("files", f.name)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = part.Write(f.data)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes(), w.FormDataContentType()
}

// upload sends the files to POST /uploads with token.
func (h *harness) upload(token string, files ...uploadFile) response {
	h.t.Helper()
	body, contentType := multipartBody(h.t, files...)
	return h.do(request{
		method: "POST", path: "/uploads", bearer: token, reader: bytes.NewReader(body),
		header: map[string][]string{"Content-Type": {contentType}},
	})
}

// uploadResult is the response of POST /uploads.
type uploadResult struct {
	EditToken    *string        `json:"edit_token"`
	Observations []uploadedFile `json:"observations"`
}

type uploadedFile struct {
	File      string `json:"file"`
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Status    string `json:"status"`
	Duplicate *bool  `json:"duplicate"`
	Editable  *bool  `json:"editable"`
	Error     *struct {
		Type   string `json:"type"`
		Detail string `json:"detail"`
	} `json:"error"`
}

// uploadOne uploads one file, fails the test unless it is accepted, and
// returns its observation id.
func (h *harness) uploadOne(token string, f uploadFile) string {
	h.t.Helper()
	r := h.upload(token, f)
	if r.status != 202 {
		h.t.Fatalf("uploading %s: status %d, body %s", f.name, r.status, r.body)
	}
	var res uploadResult
	r.json(h.t, &res)
	if len(res.Observations) != 1 || res.Observations[0].ID == "" {
		h.t.Fatalf("uploading %s: response %s, want one accepted observation", f.name, r.body)
	}
	return res.Observations[0].ID
}

// mediaFiles returns the paths of every file below the media folder,
// relative to it and with forward slashes.
func (h *harness) mediaFiles() []string {
	h.t.Helper()
	var paths []string
	err := filepath.WalkDir(h.mediaDir, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, err := filepath.Rel(h.mediaDir, path)
		paths = append(paths, filepath.ToSlash(rel))
		return err
	})
	if err != nil {
		h.t.Fatalf("listing the media folder: %v", err)
	}
	return paths
}

// observation is the response of GET /observations/{oid}.
type observation struct {
	ID           string    `json:"id"`
	Version      int       `json:"version"`
	Kind         string    `json:"kind"`
	Status       string    `json:"status"`
	FileName     string    `json:"file_name"`
	UploadedAt   string    `json:"uploaded_at"`
	CapturedAt   string    `json:"captured_at"`
	CurrentCycle bool      `json:"current_cycle"`
	Language     *string   `json:"language"`
	Screens      []string  `json:"screens"`
	Cities       []string  `json:"cities"`
	Error        *string   `json:"error"`
	ProcessingMs *int      `json:"processing_ms"`
	Readings     []reading `json:"readings"`
	Summary      counts    `json:"summary"`
	EditedBy     *string   `json:"edited_by"`
	MediaURL     *string   `json:"media_url"`
	PreviewURL   *string   `json:"preview_url"`
}

type reading struct {
	ID        string          `json:"id"`
	City      *extractedValue `json:"city"`
	Item      *extractedValue `json:"item"`
	Price     *extractedValue `json:"price"`
	PricePct  *extractedValue `json:"price_pct"`
	Stock     *extractedValue `json:"stock"`
	Status    string          `json:"status"`
	Reason    *string         `json:"reason"`
	Screen    *string         `json:"screen"`
	Partial   *bool           `json:"partial"`
	Locations []location      `json:"locations"`
	Warnings  []string        `json:"warnings"`
	EditedBy  *string         `json:"edited_by"`
	EditedAt  *string         `json:"edited_at"`
}

type location struct {
	FrameMs *int  `json:"frame_ms"`
	Bbox    []int `json:"bbox"`
	Matches bool  `json:"matches"`
}

type extractedValue struct {
	Value      any      `json:"value"`
	Raw        *string  `json:"raw"`
	Confidence *float64 `json:"confidence"`
	Engine     *string  `json:"engine"`
}

// getObservation fetches an observation and fails the test unless that works.
func (h *harness) getObservation(token, id string) observation {
	h.t.Helper()
	r := h.do(request{method: "GET", path: "/observations/" + id, bearer: token})
	if r.status != 200 {
		h.t.Fatalf("GET /observations/%s: status %d, body %s", id, r.status, r.body)
	}
	var o observation
	r.json(h.t, &o)
	return o
}

// ---------- The worker's side: the queue functions ----------

// worker is a database connection as the worker's role, which may only call
// the queue functions.
type worker struct {
	t    *testing.T
	conn *pgx.Conn
	// id is the worker ID it claims with.
	id string
}

// roleURL is the test database's URL with a role's credentials.
func (h *harness) roleURL(role, password string) string {
	u, err := url.Parse(h.dbURL)
	if err != nil {
		h.t.Fatal(err)
	}
	u.User = url.UserPassword(role, password)
	return u.String()
}

// workerURL is the test database's URL with the worker role's credentials.
func (h *harness) workerURL() string { return h.roleURL("uw_worker", testWorkerPassword) }

// worker connects to the database as the worker role.
func (h *harness) worker() *worker {
	h.t.Helper()
	conn, err := pgx.Connect(context.Background(), h.workerURL())
	if err != nil {
		h.t.Fatalf("connecting as the worker role: %v", err)
	}
	h.t.Cleanup(func() { conn.Close(context.Background()) })
	return &worker{t: h.t, conn: conn, id: "test-worker"}
}

// claimedJob is a row of claim_job.
type claimedJob struct {
	JobID         int64
	Attempt       int
	ObservationID string
	Kind          string
	ContentType   string
	MediaPath     string
}

// claim calls claim_job with a lease of 5 minutes. ok is false when no job
// is waiting.
func (w *worker) claim() (job claimedJob, ok bool) {
	w.t.Helper()
	return w.claimFor(5 * time.Minute)
}

// claimFor calls claim_job with the given lease. It reads the columns that
// workers read before jobs had a trace context, so every test that uses it
// also shows that such a worker still works. See also mustClaimTraced.
func (w *worker) claimFor(lease time.Duration) (job claimedJob, ok bool) {
	w.t.Helper()
	err := w.conn.QueryRow(context.Background(),
		"SELECT job_id, attempt, observation_id, kind, content_type, media_path FROM claim_job($1, $2)",
		w.id, lease,
	).Scan(&job.JobID, &job.Attempt, &job.ObservationID, &job.Kind, &job.ContentType, &job.MediaPath)
	if errors.Is(err, pgx.ErrNoRows) {
		return claimedJob{}, false
	}
	if err != nil {
		w.t.Fatalf("claim_job: %v", err)
	}
	return job, true
}

// mustClaim claims the next job and fails the test unless there is one.
func (w *worker) mustClaim() claimedJob {
	w.t.Helper()
	job, ok := w.claim()
	if !ok {
		w.t.Fatal("claim_job returned no job")
	}
	return job
}

// extend calls extend_job, which renews the lease of a claimed job.
func (w *worker) extend(job claimedJob, lease time.Duration) bool {
	w.t.Helper()
	var extended bool
	err := w.conn.QueryRow(context.Background(), "SELECT extend_job($1, $2, $3)",
		job.JobID, job.Attempt, lease).Scan(&extended)
	if err != nil {
		w.t.Fatalf("extend_job: %v", err)
	}
	return extended
}

// complete calls complete_job with doc. A prepared document must match the
// shared result-document schema; the test fails otherwise.
func (w *worker) complete(job claimedJob, doc map[string]any) bool {
	w.t.Helper()
	if err := validateResultDocument(doc); err != nil {
		w.t.Fatalf("the prepared result document doesn't match the shared schema: %v", err)
	}
	done, err := w.completeUnchecked(job, doc)
	if err != nil {
		w.t.Fatalf("complete_job: %v", err)
	}
	return done
}

// completeUnchecked calls complete_job with any document.
func (w *worker) completeUnchecked(job claimedJob, doc any) (bool, error) {
	data, err := json.Marshal(doc)
	if err != nil {
		w.t.Fatal(err)
	}
	var done bool
	err = w.conn.QueryRow(context.Background(), "SELECT complete_job($1, $2, $3)",
		job.JobID, job.Attempt, string(data)).Scan(&done)
	return done, err
}

// fail calls fail_job.
func (w *worker) fail(job claimedJob, message string) bool {
	w.t.Helper()
	var done bool
	err := w.conn.QueryRow(context.Background(), "SELECT fail_job($1, $2, $3)",
		job.JobID, job.Attempt, message).Scan(&done)
	if err != nil {
		w.t.Fatalf("fail_job: %v", err)
	}
	return done
}

// sqlState returns the SQLSTATE of a Postgres error, or "".
func sqlState(err error) string {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return pgErr.Code
	}
	return ""
}

// ---------- Prepared result documents ----------

// resultDoc is a result document with the given readings, as the worker
// would hand it to complete_job. Without readings, no screen was recognised.
func resultDoc(readings ...map[string]any) map[string]any {
	screens := []any{}
	cities := []any{}
	seen := map[string]bool{}
	for _, r := range readings {
		if s := r["screen"].(string); !seen["s:"+s] {
			seen["s:"+s] = true
			screens = append(screens, s)
		}
		if c, ok := r["city"].(map[string]any); ok && c["value"] != nil {
			if name := c["value"].(string); !seen["c:"+name] {
				seen["c:"+name] = true
				cities = append(cities, name)
			}
		}
	}
	var language any = "en"
	if readings == nil {
		readings, language, screens = []map[string]any{}, nil, []any{"unknown"}
	}
	return map[string]any{
		"processing_ms": 240,
		"language":      language,
		"screens":       screens,
		"cities":        cities,
		"warnings":      []any{},
		"readings":      readings,
	}
}

// ocrReading is an accepted Purchase-tab reading of a market card: price and
// percentage read with confidence conf, stock with confidence 0.9.
func ocrReading(city, item string, price, pct, stock int, conf float64) map[string]any {
	line := fmt.Sprintf("%d %d%%", price, pct)
	return map[string]any{
		"city":      extracted(city, strings.ToUpper(city), 0.97),
		"item":      extracted(item, item, 0.95),
		"price":     extracted(price, line, conf),
		"price_pct": extracted(pct, line, conf),
		"stock":     extracted(stock, fmt.Sprint(stock), 0.9),
		"screen":    "purchase",
		"partial":   false,
		"locations": []any{place(nil, true)},
		"warnings":  []any{},
		"rejected":  false,
		"reason":    nil,
	}
}

// place is a place of a reading in the result document: in the frame at
// frameMs, or in a screenshot (nil).
func place(frameMs any, matches bool) map[string]any {
	return map[string]any{"frame_ms": frameMs, "bbox": []any{40, 600, 1000, 210}, "matches": matches}
}

// withPlaces returns the reading with these places instead of its own.
func withPlaces(reading map[string]any, places ...any) map[string]any {
	r := maps.Clone(reading)
	r["locations"] = places
	return r
}

// rejectedReading is a reading rejected for reason, e.g. a card whose city
// wasn't read.
func rejectedReading(reading map[string]any, reason string) map[string]any {
	r := map[string]any{}
	for k, v := range reading {
		r[k] = v
	}
	r["rejected"] = true
	r["reason"] = reason
	return r
}

func extracted(value any, raw string, conf float64) map[string]any {
	return map[string]any{"value": value, "raw": raw, "confidence": conf, "engine": "tessdata_fast"}
}

// The shared result-document schema, compiled once.
var (
	resultSchemaOnce sync.Once
	resultSchema     *jsonschema.Schema
	resultSchemaErr  error
)

// sharedResultSchemaPath is the shared schema in the repository.
const sharedResultSchemaPath = "../../../api/result-document.schema.json"

// validateResultDocument validates doc against the shared result-document
// schema with an independent JSON Schema implementation.
func validateResultDocument(doc any) error {
	resultSchemaOnce.Do(func() {
		c := jsonschema.NewCompiler()
		resultSchema, resultSchemaErr = c.Compile(sharedResultSchemaPath)
	})
	if resultSchemaErr != nil {
		return resultSchemaErr
	}
	data, err := json.Marshal(doc)
	if err != nil {
		return err
	}
	inst, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
	if err != nil {
		return err
	}
	return resultSchema.Validate(inst)
}
