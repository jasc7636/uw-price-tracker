package app_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestAnUploadedScreenshotIsQueuedUnderAnIdBasedPath(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	shot := pngFile("Screenshot_20261130-121500.png")

	r := h.upload(a.memberToken(), shot)

	if r.status != http.StatusAccepted {
		t.Fatalf("status = %d, want 202; body %s", r.status, r.body)
	}
	var res uploadResult
	r.json(t, &res)
	if len(res.Observations) != 1 {
		t.Fatalf("observations = %+v, want one", res.Observations)
	}
	got := res.Observations[0]
	if !ulidPattern.MatchString(got.ID) || got.File != shot.name || got.Kind != "image" ||
		got.Status != "queued" || got.Error != nil {
		t.Errorf("observation = %+v, want a queued image %s with a ULID", got, shot.name)
	}

	wantPath := a.ID + "/" + got.ID + ".png"
	if files := h.mediaFiles(); !slices.Equal(files, []string{wantPath}) {
		t.Fatalf("media folder holds %v, want only %s", files, wantPath)
	}
	stored, err := os.ReadFile(filepath.Join(h.mediaDir, wantPath))
	if err != nil || !bytes.Equal(stored, shot.data) {
		t.Errorf("stored file differs from the upload (err %v)", err)
	}

	o := h.getObservation(a.memberToken(), got.ID)
	if o.Status != "queued" || o.FileName != shot.name || o.Kind != "image" || len(o.Readings) != 0 {
		t.Errorf("observation = %+v, want queued %s without readings", o, shot.name)
	}
	if o.UploadedAt != "2026-11-30T12:34:00Z" || o.CapturedAt != "2026-11-30T12:15:00Z" || !o.CurrentCycle {
		t.Errorf("uploaded_at %s, captured_at %s, current_cycle %v; want the upload time and the time in the file name, in the current cycle",
			o.UploadedAt, o.CapturedAt, o.CurrentCycle)
	}
}

func TestFilesAreRecognisedByTheirContentNotTheirName(t *testing.T) {
	h := newHarness(t, "UPLOAD_MAX_FILE_BYTES", "4096")
	a := h.createAlliance("Northern Traders")
	big := pngFile("big.png")
	big.data = append(big.data, make([]byte, 4096)...)

	r := h.upload(a.memberToken(),
		jpegFile("photo.png"),                                // a JPEG named .png
		uploadFile{name: "notes.png", data: []byte("hello")}, // text named .png
		webpFile("shot.webp"),
		big,
		pngFile("../../etc/passwd"),
	)

	if r.status != http.StatusAccepted {
		t.Fatalf("status = %d, want 202; body %s", r.status, r.body)
	}
	var res uploadResult
	r.json(t, &res)
	got := map[string]string{}
	var ids []string
	for _, o := range res.Observations {
		switch {
		case o.Error != nil:
			got[o.File] = o.Error.Type
			if o.ID != "" {
				t.Errorf("rejected %s has observation id %s", o.File, o.ID)
			}
		case o.Status == "queued" && ulidPattern.MatchString(o.ID):
			got[o.File] = "queued"
			ids = append(ids, o.ID)
		default:
			t.Errorf("unexpected entry %+v", o)
		}
	}
	want := map[string]string{
		"photo.png": "queued", "notes.png": "unsupported_media_type", "shot.webp": "queued",
		"big.png": "file_too_large", "passwd": "queued",
	}
	if len(res.Observations) != 5 || !equalMaps(got, want) {
		t.Errorf("results = %v, want %v, one per file in upload order", got, want)
	}

	// Paths come from ids and the detected type only.
	wantFiles := []string{a.ID + "/" + ids[0] + ".jpg", a.ID + "/" + ids[1] + ".webp", a.ID + "/" + ids[2] + ".png"}
	files := h.mediaFiles()
	slices.Sort(files)
	slices.Sort(wantFiles)
	if !slices.Equal(files, wantFiles) {
		t.Errorf("media folder holds %v, want %v", files, wantFiles)
	}
}

func TestAnUploadWithoutAnAcceptedFileFails(t *testing.T) {
	h := newHarness(t, "UPLOAD_MAX_FILE_BYTES", "4096")
	a := h.createAlliance("Northern Traders")
	text := uploadFile{name: "notes.txt", data: []byte("hello")}
	big := uploadFile{name: "big.png", data: append(pngFile("big.png").data, make([]byte, 4096)...)}

	p := wantProblem(t, h.upload(a.memberToken(), text, text), http.StatusUnsupportedMediaType)
	if len(p.Errors) != 2 || p.Errors[1].Pointer != "/files/1" || !strings.Contains(p.Errors[1].Detail, "unsupported_media_type") {
		t.Errorf("errors = %+v, want one per file", p.Errors)
	}
	wantProblem(t, h.upload(a.memberToken(), big), http.StatusRequestEntityTooLarge)
	wantProblem(t, h.upload(a.memberToken(), big, text), http.StatusBadRequest)
	wantProblem(t, h.upload(a.memberToken()), http.StatusBadRequest)

	if files := h.mediaFiles(); len(files) != 0 {
		t.Errorf("media folder holds %v after rejected uploads, want nothing", files)
	}
}

// brokenReader returns data, then fails like a dropped connection.
type brokenReader struct{ data io.Reader }

func (b *brokenReader) Read(p []byte) (int, error) {
	n, err := b.data.Read(p)
	if errors.Is(err, io.EOF) {
		return n, io.ErrUnexpectedEOF
	}
	return n, err
}

func TestAnInterruptedUploadLeavesNoObservationBehind(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	body, contentType := multipartBody(t, pngFile("first.png"), pngFile("second.png"))
	// The connection drops in the middle of the second file.
	cut := bytes.LastIndex(body, pngSignature) + 20

	r := h.do(request{
		method: "POST", path: "/uploads", bearer: a.memberToken(),
		reader: &brokenReader{bytes.NewReader(body[:cut])},
		header: http.Header{"Content-Type": {contentType}},
	})

	wantProblem(t, r, http.StatusBadRequest)
	if n := h.count("SELECT count(*) FROM observations"); n != 0 {
		t.Errorf("%d observations after an interrupted upload, want none", n)
	}
	if n := h.count("SELECT count(*) FROM jobs"); n != 0 {
		t.Errorf("%d jobs after an interrupted upload, want none", n)
	}
	if files := h.mediaFiles(); len(files) != 0 {
		t.Errorf("media folder holds %v after an interrupted upload, want nothing", files)
	}
}

func TestAnotherAlliancesObservationIsNotFound(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	other := h.createAlliance("Someone Else")
	id := h.uploadOne(a.memberToken(), pngFile("shot.png"))

	wantProblem(t, h.do(request{method: "GET", path: "/observations/" + id, bearer: other.adminToken()}),
		http.StatusNotFound)
	wantProblem(t, h.do(request{method: "GET", path: "/observations/01JE5Q8M3XK2T4V7W9Y0Z1A2B3", bearer: a.memberToken()}),
		http.StatusNotFound)
}

// count runs a counting query on the test database, for checks that
// something is never stored.
func (h *harness) count(sql string) int {
	h.t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, h.dbURL)
	if err != nil {
		h.t.Fatal(err)
	}
	defer conn.Close(ctx)
	var n int
	if err := conn.QueryRow(ctx, sql).Scan(&n); err != nil {
		h.t.Fatalf("%s: %v", sql, err)
	}
	return n
}

func equalMaps(a, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}
	for k, v := range a {
		if b[k] != v {
			return false
		}
	}
	return true
}

// pngSignature starts every PNG file.
var pngSignature = []byte{0x89, 'P', 'N', 'G'}
