package app_test

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oklog/ulid/v2"
)

// cleanUp runs one pass of the media cleanup.
func (h *harness) cleanUp() {
	h.t.Helper()
	if err := h.app.CleanUpMedia(context.Background()); err != nil {
		h.t.Fatalf("cleaning up media: %v", err)
	}
}

// writeMediaFile writes a file below the media folder, last modified at
// modified.
func (h *harness) writeMediaFile(path string, modified time.Time) {
	h.t.Helper()
	full := filepath.Join(h.mediaDir, filepath.FromSlash(path))
	if err := os.MkdirAll(filepath.Dir(full), 0o750); err != nil {
		h.t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte("left over"), 0o640); err != nil {
		h.t.Fatal(err)
	}
	h.touchMediaFile(path, modified)
}

func (h *harness) touchMediaFile(path string, modified time.Time) {
	h.t.Helper()
	if err := os.Chtimes(filepath.Join(h.mediaDir, filepath.FromSlash(path)), modified, modified); err != nil {
		h.t.Fatal(err)
	}
}

func TestTheCleanupRemovesOldFilesWithoutAnObservation(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), pngFile("shot.png"))
	kept := a.ID + "/" + id + ".png"

	now := h.clock.Now()
	old, recent := now.Add(-61*time.Minute), now.Add(-50*time.Minute)
	orphan := a.ID + "/" + ulid.Make().String() + ".mp4"
	recentOrphan := a.ID + "/" + ulid.Make().String() + ".png"
	goneAlliance := ulid.Make().String() + "/" + ulid.Make().String() + ".jpg"
	h.touchMediaFile(kept, old.Add(-24*time.Hour))
	h.writeMediaFile(orphan, old)
	h.writeMediaFile(recentOrphan, recent)
	h.writeMediaFile(goneAlliance, old)
	h.writeMediaFile(".tmp/0123456789abcdef0123456789abcdef.part", old)
	h.writeMediaFile(".tmp/fedcba9876543210fedcba9876543210.part", recent)
	h.writeMediaFile("README.txt", old) // not the server's: left alone

	h.cleanUp()

	want := []string{kept, recentOrphan, ".tmp/fedcba9876543210fedcba9876543210.part", "README.txt"}
	got := h.mediaFiles()
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("after the cleanup the media folder holds %v, want %v", got, want)
	}
	if o := h.getObservation(a.memberToken(), id); o.ID != id {
		t.Errorf("observation %s gone after the cleanup", id)
	}
}

func TestTheCleanupRemovesOldPicturesWithoutAnObservation(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.uploadOne(a.memberToken(), recordingFile("rec.mp4"))
	w := h.worker()
	w.complete(w.mustClaim(), resultDoc()) // no reading points to its picture

	now := h.clock.Now()
	old, recent := now.Add(-61*time.Minute), now.Add(-50*time.Minute)
	gone, justGone := ulid.Make().String(), ulid.Make().String()
	recording, picture := a.ID+"/"+id+".mp4", a.ID+"/"+id+"_4200ms.jpg"
	recentOrphan := a.ID + "/" + justGone + "_0ms.jpg"
	notTheStores := []string{
		a.ID + "/" + gone + "_0ms.jpg.bak",
		a.ID + "/" + gone + "_0ms.png",
		a.ID + "/" + gone + "_ms.jpg",
		a.ID + "/" + gone + "_first.jpg",
		a.ID + "/copy_of_" + gone + "_0ms.jpg",
		gone + "_0ms.jpg",
	}
	h.touchMediaFile(recording, old)
	h.writeMediaFile(picture, old)
	h.writeMediaFile(recentOrphan, recent)
	for _, path := range notTheStores {
		h.writeMediaFile(path, old)
	}
	h.writeMediaFile(a.ID+"/"+gone+"_0ms.jpg", old)
	h.writeMediaFile(a.ID+"/"+gone+"_4200ms.jpg", old)
	h.writeMediaFile(ulid.Make().String()+"/"+gone+"_0ms.jpg", old) // of an alliance that is gone too

	h.cleanUp()

	got, want := h.mediaFiles(), append(notTheStores, recording, picture, recentOrphan)
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("after the cleanup the media folder holds %v, want %v", got, want)
	}
}

func TestTheCleanupLeavesTheFilesOfAnUploadInProgressAlone(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	// Every file written from now on is over an hour old by the clock.
	h.clock.Set(time.Now().Add(2 * time.Hour))

	body, contentType := multipartBody(t, pngFile("first.png"), pngFile("second.png"))
	cut := bytes.LastIndex(body, pngSignature) + 20 // within the second file
	pr, pw := io.Pipe()
	done := make(chan response, 1)
	go func() {
		done <- h.do(request{method: "POST", path: "/uploads", bearer: a.memberToken(), reader: pr,
			header: http.Header{"Content-Type": {contentType}}})
	}()
	if _, err := pw.Write(body[:cut]); err != nil {
		t.Fatal(err)
	}
	// The first file is in place, the second one is being written.
	deadline := time.Now().Add(5 * time.Second)
	for !hasFileIn(h.mediaFiles(), a.ID+"/") || !hasFileIn(h.mediaFiles(), ".tmp/") {
		if time.Now().After(deadline) {
			t.Fatalf("media folder holds %v, want the first file in place and the second in .tmp", h.mediaFiles())
		}
		time.Sleep(10 * time.Millisecond)
	}

	h.cleanUp()

	if _, err := pw.Write(body[cut:]); err != nil {
		t.Fatal(err)
	}
	_ = pw.Close()
	r := <-done
	if r.status != http.StatusAccepted {
		t.Fatalf("status = %d, want 202; body %s", r.status, r.body)
	}
	var res uploadResult
	r.json(t, &res)
	for _, o := range res.Observations {
		path := a.ID + "/" + o.ID + ".png"
		if !slices.Contains(h.mediaFiles(), path) {
			t.Errorf("file %s of %s missing after the cleanup", path, o.File)
		}
	}
	h.cleanUp() // committed now: still kept
	if files := h.mediaFiles(); len(files) != 2 {
		t.Errorf("media folder holds %v, want the two uploaded files", files)
	}
}

func hasFileIn(files []string, prefix string) bool {
	return slices.ContainsFunc(files, func(f string) bool { return strings.HasPrefix(f, prefix) })
}
