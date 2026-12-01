package app_test

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

// uploadOutcomes uploads files and returns each file's outcome by name:
// "queued", "duplicate" or its error type.
func (h *harness) uploadOutcomes(token string, files ...uploadFile) (int, map[string]string) {
	h.t.Helper()
	r := h.upload(token, files...)
	var res uploadResult
	if r.status == http.StatusAccepted {
		r.json(h.t, &res)
	}
	got := map[string]string{}
	for _, o := range res.Observations {
		switch {
		case o.Error != nil:
			got[o.File] = o.Error.Type
			if o.ID != "" {
				h.t.Errorf("rejected %s has observation id %s", o.File, o.ID)
			}
		case o.Duplicate != nil && *o.Duplicate:
			got[o.File] = "duplicate"
		default:
			got[o.File] = o.Status
		}
	}
	return r.status, got
}

func TestImagesAreLimitedInPixelsOnTheirLongerSide(t *testing.T) {
	h := newHarness(t, "UPLOAD_MAX_DIMENSION", "64")
	a := h.createAlliance("Northern Traders")

	status, got := h.uploadOutcomes(a.memberToken(),
		pngImage("wide.png", 65, 4, nil),
		pngImage("square.png", 64, 64, nil),
		jpegImage("tall.jpg", 4, 65, nil),
		jpegImage("fits.jpg", 64, 8, nil),
		webpImage("wide.webp", 65, 4, nil),
		webpImage("fits.webp", 8, 64, nil),
		webpImage("extended.webp", 4, 65, &exifTags{orientation: 6}),
		// Stored 65 wide, shown 65 tall once rotated: too large either way.
		jpegImage("rotated.jpg", 65, 8, &exifTags{orientation: 6}),
		jpegImage("rotated-fits.jpg", 64, 8, &exifTags{orientation: 8}),
	)

	if status != http.StatusAccepted {
		t.Fatalf("status = %d, want 202", status)
	}
	want := map[string]string{
		"wide.png": "file_too_large", "square.png": "queued",
		"tall.jpg": "file_too_large", "fits.jpg": "queued",
		"wide.webp": "file_too_large", "fits.webp": "queued", "extended.webp": "file_too_large",
		"rotated.jpg": "file_too_large", "rotated-fits.jpg": "queued",
	}
	if !equalMaps(got, want) {
		t.Errorf("outcomes = %v, want %v", got, want)
	}
	if n := h.count("SELECT count(*) FROM observations"); n != 4 {
		t.Errorf("%d observations, want 4: rejected files get none", n)
	}
}

func TestImagesMayBe4096PixelsByDefault(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")

	_, got := h.uploadOutcomes(a.memberToken(),
		pngImage("fits.png", 4096, 2, nil), pngImage("too-wide.png", 4097, 2, nil))

	if want := map[string]string{"fits.png": "queued", "too-wide.png": "file_too_large"}; !equalMaps(got, want) {
		t.Errorf("outcomes = %v, want %v", got, want)
	}
}

func TestFilesWhoseHeadersCantBeReadAreRejectedAsUnreadable(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	good := pngImage("good.png", 8, 8, nil)
	// The header is intact, the pixel data isn't: the worker finds out.
	damaged := pngImage("damaged.png", 8, 8, nil)
	damaged.data = append(damaged.data[:40], randomBytes(40)...)

	status, got := h.uploadOutcomes(a.memberToken(),
		good,
		damaged,
		uploadFile{name: "cut.png", data: good.data[:14]},
		uploadFile{name: "cut.jpg", data: jpegImage("x.jpg", 8, 8, nil).data[:30]},
		uploadFile{name: "cut.webp", data: webpFile("x.webp").data[:14]},
		uploadFile{name: "cut.mp4", data: video{brand: "isom", width: 8, height: 8, seconds: 1}.file("x").data[:40]},
	)

	if status != http.StatusAccepted {
		t.Fatalf("status = %d, want 202", status)
	}
	want := map[string]string{
		"good.png": "queued", "damaged.png": "queued",
		"cut.png": "unreadable", "cut.jpg": "unreadable", "cut.webp": "unreadable", "cut.mp4": "unreadable",
	}
	if !equalMaps(got, want) {
		t.Errorf("outcomes = %v, want %v", got, want)
	}

	p := wantProblem(t, h.upload(a.memberToken(), uploadFile{name: "cut.png", data: good.data[:14]}),
		http.StatusBadRequest)
	if len(p.Errors) != 1 || !strings.Contains(p.Errors[0].Detail, "unreadable") {
		t.Errorf("errors = %+v, want the file's reason", p.Errors)
	}
}

func TestVideosAreCheckedFromTheirHeadersAndQueuedLikeImages(t *testing.T) {
	h := newHarness(t, "UPLOAD_MAX_DIMENSION", "1920") // and 180 s by default
	a := h.createAlliance("Northern Traders")

	status, got := h.uploadOutcomes(a.memberToken(),
		video{brand: "mp42", width: 888, height: 1920, seconds: 180}.file("recording.mp4"),
		video{brand: "qt  ", width: 1920, height: 888, seconds: 12.5, moovAtEnd: true}.file("IMG_0412.MOV"),
		video{brand: "isom", width: 888, height: 1920, seconds: 180.1}.file("long.mp4"),
		video{brand: "isom", width: 1080, height: 2340, seconds: 10}.file("large.mp4"),
		video{brand: "isom", seconds: 10, noVideoTrack: true}.file("sound.mp4"),
		video{brand: "heic", width: 64, height: 64, seconds: 1}.file("photo.heic"),
	)

	if status != http.StatusAccepted {
		t.Fatalf("status = %d, want 202", status)
	}
	want := map[string]string{
		"recording.mp4": "queued", "IMG_0412.MOV": "queued",
		"long.mp4": "video_too_long", "large.mp4": "file_too_large",
		"sound.mp4": "unsupported_media_type", "photo.heic": "unsupported_media_type",
	}
	if !equalMaps(got, want) {
		t.Errorf("outcomes = %v, want %v", got, want)
	}

	w := h.worker()
	jobs := map[string]claimedJob{}
	for range 2 {
		j := w.mustClaim()
		jobs[j.ContentType] = j
	}
	for contentType, ext := range map[string]string{"video/mp4": ".mp4", "video/quicktime": ".mov"} {
		j, ok := jobs[contentType]
		if !ok || j.Kind != "video" || !strings.HasSuffix(j.MediaPath, ext) {
			t.Errorf("jobs = %+v, want a %s video job for a %s file", jobs, contentType, ext)
		}
	}

	wantProblem(t, h.upload(a.memberToken(),
		video{brand: "isom", width: 888, height: 1920, seconds: 600}.file("long.mp4")),
		http.StatusBadRequest)
}

// uploadIDs uploads files, fails the test unless the request is accepted,
// and returns the observation id of each accepted file by name.
func (h *harness) uploadIDs(token string, files ...uploadFile) map[string]string {
	h.t.Helper()
	r := h.upload(token, files...)
	if r.status != http.StatusAccepted {
		h.t.Fatalf("upload: status %d, body %s", r.status, r.body)
	}
	var res uploadResult
	r.json(h.t, &res)
	ids := map[string]string{}
	for _, o := range res.Observations {
		if o.ID != "" {
			ids[o.File] = o.ID
		}
	}
	return ids
}

func TestTheCaptureTimeComesFromMetadataThenTheFileNameThenTheUpload(t *testing.T) {
	h := newHarness(t) // the upload happens at 2026-11-30 12:34 UTC
	a := h.createAlliance("Northern Traders")

	ids := h.uploadIDs(a.memberToken(),
		// EXIF with its time zone.
		pngImage("Screenshot_20261130-080000.png", 8, 8,
			&exifTags{dateTimeOriginal: "2026:11:30 11:15:07", offsetTimeOriginal: "+01:00"}),
		// EXIF without a time zone is taken as UTC.
		jpegImage("Screenshot_20261130-080000.jpg", 8, 8, &exifTags{dateTimeOriginal: "2026:11:30 11:15:07"}),
		// Only IFD0's DateTime.
		webpImage("shot.webp", 8, 8, &exifTags{dateTime: "2026:11:29 21:00:00"}),
		// An empty EXIF date doesn't count; the file name does.
		jpegImage("Screenshot_20261130-111500.jpg", 8, 8, &exifTags{dateTimeOriginal: "0000:00:00 00:00:00"}),
		// The creation time in the movie header.
		video{brand: "mp42", width: 8, height: 8, seconds: 5, created: time.Date(2026, 11, 30, 9, 59, 58, 0, time.UTC)}.
			file("Screen_Recording_20261130-080000.mp4"),
		// File names, also with something after the time.
		pngImage("Screenshot_20261130-120501.png", 8, 8, nil),
		jpegImage("Screenshot_20261130-120502_Uncharted Waters.jpg", 8, 8, nil),
		video{brand: "qt  ", width: 8, height: 8, seconds: 5}.file("Screen_Recording_20261130-121000.mov"),
		// Neither: the upload time.
		pngImage("shot.png", 8, 8, nil),
		pngImage("Screenshot_20261341-250000.png", 8, 8, nil),
		// A capture time after the upload can't be right: the upload time.
		jpegImage("future.jpg", 8, 8, &exifTags{dateTimeOriginal: "2026:11:30 13:34:00"}),
	)

	want := map[string]string{
		"Screenshot_20261130-080000.png":                  "2026-11-30T10:15:07Z",
		"Screenshot_20261130-080000.jpg":                  "2026-11-30T11:15:07Z",
		"shot.webp":                                       "2026-11-29T21:00:00Z",
		"Screenshot_20261130-111500.jpg":                  "2026-11-30T11:15:00Z",
		"Screen_Recording_20261130-080000.mp4":            "2026-11-30T09:59:58Z",
		"Screenshot_20261130-120501.png":                  "2026-11-30T12:05:01Z",
		"Screenshot_20261130-120502_Uncharted Waters.jpg": "2026-11-30T12:05:02Z",
		"Screen_Recording_20261130-121000.mov":            "2026-11-30T12:10:00Z",
		"shot.png":                                        "2026-11-30T12:34:00Z",
		"Screenshot_20261341-250000.png":                  "2026-11-30T12:34:00Z",
		"future.jpg":                                      "2026-11-30T12:34:00Z",
	}
	if len(ids) != len(want) {
		t.Fatalf("accepted %v, want all %d files", ids, len(want))
	}
	for name, captured := range want {
		if o := h.getObservation(a.memberToken(), ids[name]); o.CapturedAt != captured {
			t.Errorf("%s: captured_at = %s, want %s", name, o.CapturedAt, captured)
		}
	}
}

func TestAFileUploadedBeforeIsADuplicateOfItsObservation(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	other := h.createAlliance("Someone Else")
	shot, recording := pngFile("shot.png"), video{brand: "mp42", width: 8, height: 8, seconds: 3}.file("rec.mp4")
	first := h.uploadIDs(a.memberToken(), shot)
	w := h.worker()
	w.complete(w.mustClaim(), resultDoc())
	first["rec.mp4"] = h.uploadOne(a.memberToken(), recording)

	again := uploadFile{name: "copy of shot.png", data: shot.data}
	r := h.upload(a.memberToken(), again, recording, pngFile("new.png"), pngFile("twice.png"))
	if r.status != http.StatusAccepted {
		t.Fatalf("status = %d, want 202; body %s", r.status, r.body)
	}
	var res uploadResult
	r.json(t, &res)
	byName := map[string]uploadedFile{}
	for _, o := range res.Observations {
		byName[o.File] = o
	}
	for name, want := range map[string]struct{ id, kind, status string }{
		"copy of shot.png": {first["shot.png"], "image", "done"},
		"rec.mp4":          {first["rec.mp4"], "video", "queued"},
	} {
		got := byName[name]
		if got.ID != want.id || got.Kind != want.kind || got.Status != want.status ||
			got.Duplicate == nil || !*got.Duplicate || got.Editable == nil || *got.Editable {
			t.Errorf("%s = %+v, want the existing %s observation %s (%s), duplicate and not editable",
				name, got, want.kind, want.id, want.status)
		}
	}
	if o := byName["new.png"]; o.Status != "queued" || o.Duplicate == nil || *o.Duplicate {
		t.Errorf("new.png = %+v, want a new queued observation", o)
	}
	if n := h.count("SELECT count(*) FROM observations"); n != 4 {
		t.Errorf("%d observations, want 4: duplicates store nothing new", n)
	}
	if n := h.count("SELECT count(*) FROM jobs"); n != 3 {
		t.Errorf("%d jobs, want 3: duplicates create no job", n)
	}
	if files := h.mediaFiles(); len(files) != 4 {
		t.Errorf("media folder holds %v, want the 4 observations' files", files)
	}

	// The same file twice in one request; only duplicates is still a success.
	twice := pngFile("a.png")
	ids := h.uploadIDs(a.memberToken(), twice, uploadFile{name: "b.png", data: twice.data})
	if ids["a.png"] == "" || ids["b.png"] != ids["a.png"] {
		t.Errorf("ids = %v, want the second copy to be a duplicate of the first", ids)
	}
	if status, got := h.uploadOutcomes(a.memberToken(), shot); status != http.StatusAccepted || got["shot.png"] != "duplicate" {
		t.Errorf("upload of only a duplicate: %d %v, want 202 with a duplicate", status, got)
	}

	// Another alliance's upload of the same file is its own observation.
	if id := h.uploadOne(other.memberToken(), shot); id == first["shot.png"] {
		t.Errorf("another alliance got the existing observation %s", id)
	}
}

// countingReader counts the bytes read from it.
type countingReader struct {
	r io.Reader
	n int64
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n += int64(n)
	return n, err
}

func TestARequestOverTheTotalSizeLimitIsRefusedWithoutReadingItAll(t *testing.T) {
	const limit = 64 << 10
	h := newHarness(t, "UPLOAD_MAX_REQUEST_BYTES", "65536")
	a := h.createAlliance("Northern Traders")
	big := pngFile("big.png")
	big.data = append(big.data, make([]byte, 4<<20)...) // within the per-file limit
	body, contentType := multipartBody(t, pngFile("small.png"), big)
	header := http.Header{"Content-Type": {contentType}}

	// A declared length over the limit: refused before reading.
	declared := &countingReader{r: bytes.NewReader(body)}
	r := h.do(request{method: "POST", path: "/uploads", bearer: a.memberToken(),
		reader: declared, contentLength: int64(len(body)), header: header})
	p := wantProblem(t, r, http.StatusRequestEntityTooLarge)
	if !strings.Contains(p.Detail, "65536") {
		t.Errorf("detail = %q, want the limit", p.Detail)
	}
	if declared.n != 0 {
		t.Errorf("read %d bytes of a request declared too large, want none", declared.n)
	}

	// No declared length: refused once the limit is passed, the file
	// already stored removed again.
	streamed := &countingReader{r: bytes.NewReader(body)}
	r = h.do(request{method: "POST", path: "/uploads", bearer: a.memberToken(), reader: streamed, header: header})
	wantProblem(t, r, http.StatusRequestEntityTooLarge)
	if streamed.n > 2*limit {
		t.Errorf("read %d bytes of a %d-byte request over a %d-byte limit", streamed.n, len(body), limit)
	}
	if n := h.count("SELECT count(*) FROM observations"); n != 0 {
		t.Errorf("%d observations after a refused request, want none", n)
	}
	if files := h.mediaFiles(); len(files) != 0 {
		t.Errorf("media folder holds %v after a refused request, want nothing", files)
	}

	// Up to the limit is fine.
	h.uploadOne(a.memberToken(), pngFile("small.png"))

	// By default the limit is 500 MB.
	h = newHarness(t)
	a = h.createAlliance("Northern Traders")
	declared = &countingReader{r: bytes.NewReader(body)}
	r = h.do(request{method: "POST", path: "/uploads", bearer: a.memberToken(),
		reader: declared, contentLength: 500_000_001, header: header})
	wantProblem(t, r, http.StatusRequestEntityTooLarge)
	if declared.n != 0 {
		t.Errorf("read %d bytes of a request declared too large, want none", declared.n)
	}
}

func TestARequestMayHoldAtMostTwentyFiles(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	var files []uploadFile
	for i := range 21 {
		files = append(files, pngFile(fmt.Sprintf("shot%02d.png", i)))
	}

	p := wantProblem(t, h.upload(a.memberToken(), files...), http.StatusBadRequest)
	if !strings.Contains(p.Detail, "20") {
		t.Errorf("detail = %q, want the limit", p.Detail)
	}
	if n := h.count("SELECT count(*) FROM observations"); n != 0 {
		t.Errorf("%d observations after a refused request, want none", n)
	}
	if files := h.mediaFiles(); len(files) != 0 {
		t.Errorf("media folder holds %v after a refused request, want nothing", files)
	}

	if status, got := h.uploadOutcomes(a.memberToken(), files[:20]...); status != http.StatusAccepted || len(got) != 20 {
		t.Errorf("20 files: status %d, %d results; want 202 with 20", status, len(got))
	}
}
