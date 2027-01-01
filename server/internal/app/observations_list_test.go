package app_test

import (
	"bytes"
	"context"
	"encoding/csv"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// observationSummary is one entry of GET /observations.
type observationSummary struct {
	ID           string   `json:"id"`
	Kind         string   `json:"kind"`
	Status       string   `json:"status"`
	FileName     string   `json:"file_name"`
	MediaURL     *string  `json:"media_url"`
	PreviewURL   *string  `json:"preview_url"`
	UploadedAt   string   `json:"uploaded_at"`
	CapturedAt   string   `json:"captured_at"`
	CurrentCycle bool     `json:"current_cycle"`
	Screens      []string `json:"screens"`
	Cities       []string `json:"cities"`
	Summary      counts   `json:"summary"`
	EditedBy     *string  `json:"edited_by"`
}

type counts struct {
	Readings int `json:"readings"`
	Current  int `json:"current"`
	Conflict int `json:"conflict"`
	Rejected int `json:"rejected"`
	Expired  int `json:"expired"`
	Warnings int `json:"warnings"`
}

type observationList struct {
	Observations []observationSummary `json:"observations"`
	NextCursor   *string              `json:"next_cursor"`
}

// listObservations calls GET /observations with query and fails the test
// unless that works.
func (h *harness) listObservations(token, query string) observationList {
	h.t.Helper()
	r := h.do(request{method: "GET", path: "/observations" + query, bearer: token})
	if r.status != 200 {
		h.t.Fatalf("GET /observations%s: status %d, body %s", query, r.status, r.body)
	}
	var l observationList
	r.json(h.t, &l)
	return l
}

// ids returns the ids of the listed observations, in order.
func (l observationList) ids() []string {
	ids := make([]string, len(l.Observations))
	for i, o := range l.Observations {
		ids[i] = o.ID
	}
	return ids
}

func TestObservationsAreListedNewestFirstWithTheirCounts(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	first := h.process(a.memberToken(), resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 100, 0.95),
		rejectedReading(ocrReading("Seville", "Pearls", 9999, 95, 1, 0.9), "implausible"),
	))
	h.clock.Set(startTime.Add(time.Minute))
	second := h.uploadOne(a.memberToken(), pngFile("queued.png"))
	h.createAlliance("Someone Else") // whose observations never show

	l := h.listObservations(a.memberToken(), "")

	if !slices.Equal(l.ids(), []string{second, first}) {
		t.Fatalf("observations = %v, want the newest %s, then %s", l.ids(), second, first)
	}
	if l.NextCursor != nil {
		t.Errorf("next_cursor = %q, want null on the last page", *l.NextCursor)
	}
	queued := l.Observations[0]
	if queued.Status != "queued" || queued.Kind != "image" || queued.FileName != "queued.png" ||
		queued.UploadedAt != "2026-11-30T12:35:00Z" || queued.Summary != (counts{}) {
		t.Errorf("queued observation = %+v, want a queued image without readings", queued)
	}
	done := l.Observations[1]
	if done.Status != "done" || !done.CurrentCycle || done.EditedBy != nil ||
		len(done.Cities) != 1 || done.Cities[0] != "Seville" || len(done.Screens) != 1 || done.Screens[0] != "purchase" {
		t.Errorf("done observation = %+v, want a done observation of Seville in the current cycle", done)
	}
	if want := (counts{Readings: 2, Current: 1, Rejected: 1}); done.Summary != want {
		t.Errorf("summary = %+v, want %+v", done.Summary, want)
	}
	if done.MediaURL == nil || *done.MediaURL != "/api/v1/observations/"+first+"/media" {
		t.Errorf("media_url = %v, want /api/v1/observations/%s/media", done.MediaURL, first)
	}
	if o := h.getObservation(a.memberToken(), first); o.Summary != done.Summary {
		t.Errorf("GET /observations/%s summary = %+v, want the list's %+v", first, o.Summary, done.Summary)
	}
}

// atFrame returns the reading as one of a recording, taken from the frame at
// frameMs.
func atFrame(reading map[string]any, frameMs int) map[string]any {
	return withPlaces(reading, place(frameMs, true))
}

// previewURLs returns the preview_url of every listed observation, and fails
// the test unless GET /observations/{oid} has the same ones.
func (h *harness) previewURLs(token string) map[string]*string {
	h.t.Helper()
	urls := map[string]*string{}
	for _, o := range h.listObservations(token, "").Observations {
		urls[o.ID] = o.PreviewURL
		if got := h.getObservation(token, o.ID).PreviewURL; !reflect.DeepEqual(got, o.PreviewURL) {
			h.t.Errorf("GET /observations/%s has another preview_url than the list", o.ID)
		}
	}
	return urls
}

func TestARecordingHasThePictureOfItsFirstFrameWithAReadingAsPreview(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	id, editToken := h.processFile(token, recordingFile("rec.mp4"), resultDoc(
		// Not in the order of the recording, and the first one is rejected.
		atFrame(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.95), 11800),
		atFrame(rejectedReading(ocrReading("Seville", "Pearls", 9999, 95, 1, 0.9), "implausible"), 4200),
		atFrame(ocrReading("Lisbon", "Pearls", 712, 95, 10, 0.9), 9000),
	))

	url := h.previewURLs(token)[id]
	if want := "/api/v1/observations/" + id + "/frames/4200"; url == nil || *url != want {
		t.Fatalf("preview_url = %v, want %s", url, want)
	}
	// The address is there without its picture, and works as it is once that is saved.
	load := request{method: "GET", path: strings.TrimPrefix(*url, "/api/v1") + "?token=" + token}
	wantProblem(t, h.do(load), http.StatusNotFound)
	picture := h.putPicture(a, id, 4200)
	if r := h.do(load); r.status != http.StatusOK || !bytes.Equal(r.body, picture) {
		t.Errorf("GET %s: status %d, want 200 with the picture", *url, r.status)
	}

	// Without that reading, it is the next frame.
	rejected := h.getObservation(token, id).Readings[1].ID
	h.mustPatch(editToken, id, map[string]any{"readings": []any{map[string]any{"id": rejected, "delete": true}}})
	url = h.previewURLs(token)[id]
	if want := "/api/v1/observations/" + id + "/frames/9000"; url == nil || *url != want {
		t.Errorf("preview_url without the first reading = %v, want %s", url, want)
	}
}

func TestThePreviewIsTheEarliestFrameOfAllPlaces(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()
	id, _ := h.processFile(token, recordingFile("rec.mp4"), resultDoc(
		withPlaces(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.95), place(9000, true), place(11800, true)),
		// Its values were read later than where it is first seen.
		withPlaces(ocrReading("Seville", "Pearls", 712, 95, 10, 0.9), place(4200, false), place(11800, true)),
	))

	url := h.previewURLs(token)[id]
	if want := "/api/v1/observations/" + id + "/frames/4200"; url == nil || *url != want {
		t.Errorf("preview_url = %v, want %s", url, want)
	}
}

func TestWithoutAFrameOfAReadingThereIsNoPreview(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	w := h.worker()
	// Recordings of different lengths, or they would be the same file.
	recording := func(seconds float64) uploadFile {
		return video{brand: "isom", width: 888, height: 1920, seconds: seconds}.file("rec.mp4")
	}
	names := map[string]string{}

	names[h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.95)))] = "a screenshot"
	empty, _ := h.processFile(token, recording(10), resultDoc())
	names[empty] = "a recording without readings"
	names[h.uploadOne(token, recording(20))] = "a recording that failed"
	if !w.fail(w.mustClaim(), "cannot decode the video") {
		t.Fatal("fail_job returned false")
	}
	names[h.uploadOne(token, recording(30))] = "a recording being read"
	w.mustClaim()
	names[h.uploadOne(token, recording(40))] = "a waiting recording"

	urls := h.previewURLs(token)
	if len(urls) != len(names) {
		t.Fatalf("%d observations, want %d", len(urls), len(names))
	}
	for id, url := range urls {
		if url != nil {
			t.Errorf("%s has the preview_url %s, want null", names[id], *url)
		}
	}
}

// withWarnings returns the reading with warnings added.
func withWarnings(reading map[string]any, warnings ...any) map[string]any {
	r := maps.Clone(reading)
	r["warnings"] = warnings
	return r
}

// markEdited marks every reading of the observation as edited by editor
// ("uploader" or "admin"). Corrections over the API (PATCH) come with
// ticket 09; until then the tests set the edit state in the database.
// TODO(09): edit through PATCH /observations/{oid} instead.
func (h *harness) markEdited(observationID, editor string) {
	h.t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, h.dbURL)
	if err != nil {
		h.t.Fatal(err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx,
		"UPDATE readings SET edited_by = $2, edited_at = $3 WHERE observation_id = $1",
		observationID, editor, h.clock.Now(),
	); err != nil {
		h.t.Fatalf("marking %s edited: %v", observationID, err)
	}
}

// listed returns the ids GET /observations lists for query.
func (h *harness) listed(token, query string) []string {
	h.t.Helper()
	return h.listObservations(token, query).ids()
}

func TestEveryFilterNarrowsTheObservations(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	tick := func() { h.clock.Set(h.clock.Now().Add(time.Minute)) }

	h.clock.Set(time.Date(2026, 11, 30, 10, 0, 0, 0, time.UTC)) // the 08:00–11:00 cycle
	old := h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 400, 86, 100, 0.9)))
	h.clock.Set(startTime)
	seville := h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.9)))
	tick()
	lisbon := h.process(token, resultDoc(ocrReading("Lisbon", "Pearls", 712, 95, 10, 0.9)))
	tick()
	both := h.process(token, resultDoc(
		ocrReading("Lisbon", "Tobacco", 430, 92, 100, 0.9),
		ocrReading("Seville", "Pearls", 700, 93, 10, 0.9),
	))
	tick()
	failed := h.uploadOne(token, pngFile("broken.png"))
	w := h.worker()
	if job := w.mustClaim(); !w.fail(job, "cannot decode the image") {
		t.Fatal("fail_job returned false")
	}
	tick()
	queued := h.uploadOne(token, pngFile("waiting.png"))
	h.markEdited(lisbon, "uploader")
	h.markEdited(both, "admin")

	cases := []struct {
		query string
		want  []string
	}{
		{"", []string{queued, failed, both, lisbon, seville, old}},
		{"?status=done", []string{both, lisbon, seville, old}},
		{"?status=queued", []string{queued}},
		{"?status=failed", []string{failed}},
		{"?city=Seville", []string{both, seville, old}},
		{"?item=Pearls", []string{both, lisbon}},
		{"?city=Seville&item=Pearls", []string{both}},
		{"?cycle=current", []string{queued, failed, both, lisbon, seville}},
		{"?cycle=all", []string{queued, failed, both, lisbon, seville, old}},
		{"?edited_by=none", []string{queued, failed, seville, old}},
		{"?edited_by=uploader", []string{lisbon}},
		{"?edited_by=admin", []string{both}},
		{"?id=" + seville, []string{seville}},
		{"?id=" + old + "&id=" + lisbon + "&id=" + queued, []string{queued, lisbon, old}},
		{"?id=" + seville + "&status=queued", []string{}},
		{"?id=01JE5Q8M3XK2T4V7W9Y0Z1A2B3", []string{}}, // unknown ids are left out
		{"?status=done&cycle=current&edited_by=none", []string{seville}},
	}
	for _, c := range cases {
		if got := h.listed(token, c.query); !slices.Equal(got, c.want) {
			t.Errorf("GET /observations%s = %v, want %v", c.query, got, c.want)
		}
	}

	other := h.createAlliance("Someone Else")
	if got := h.listed(other.memberToken(), "?id="+seville); len(got) != 0 {
		t.Errorf("another alliance lists %v by id, want nothing", got)
	}
	if o := h.listObservations(a.adminToken(), "?id="+both).Observations; len(o) != 1 || o[0].EditedBy == nil || *o[0].EditedBy != "admin" {
		t.Errorf("edited observation = %+v, want edited_by admin", o)
	}
}

func TestInvalidListParametersAreRefused(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	for _, query := range []string{
		"?status=lost", "?city=Atlantis", "?item=Gold%20Bars", "?cycle=previous", "?edited_by=someone",
		"?needs_review=maybe", "?limit=0", "?limit=201", "?limit=ten", "?cursor=nonsense", "?format=xml",
		"?id=not-a-ulid",
	} {
		r := h.do(request{method: "GET", path: "/observations" + query, bearer: a.memberToken()})
		wantProblem(t, r, http.StatusBadRequest)
	}
	var ids strings.Builder
	for range 201 {
		ids.WriteString("&id=01JE5Q8M3XK2T4V7W9Y0Z1A2B3")
	}
	r := h.do(request{method: "GET", path: "/observations?" + ids.String()[1:], bearer: a.memberToken()})
	wantProblem(t, r, http.StatusBadRequest)
}

func TestReadingStatusesFollowTheCurrentPriceAndExpireAtTheReset(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	tick := func() { h.clock.Set(h.clock.Now().Add(time.Minute)) }

	agreeing := h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.9)))
	tick()
	// Outvoted by the more confident 412 at 88 %.
	conflicting := h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 400, 86, 100, 0.5)))
	tick()
	rejected := h.process(token, resultDoc(
		ocrReading("Lisbon", "Tobacco", 430, 92, 100, 0.9),
		rejectedReading(ocrReading("Lisbon", "Gold", 1, 92, 100, 0.9), "implausible"),
	))
	tick()
	warned := h.process(token, resultDoc(
		withWarnings(ocrReading("Lisbon", "Pearls", 712, 95, 10, 0.9), "stock_implausible")))
	tick()
	warnedButEdited := h.process(token, resultDoc(
		withWarnings(ocrReading("Lisbon", "Fish", 70, 100, 10, 0.9), "engines_disagreed")))
	h.markEdited(warnedButEdited, "uploader")

	byID := func(query string) map[string]observationSummary {
		m := map[string]observationSummary{}
		for _, o := range h.listObservations(token, query).Observations {
			m[o.ID] = o
		}
		return m
	}
	before := byID("")
	wantCounts := map[string]counts{
		agreeing:        {Readings: 1, Current: 1},
		conflicting:     {Readings: 1, Conflict: 1},
		rejected:        {Readings: 2, Current: 1, Rejected: 1},
		warned:          {Readings: 1, Current: 1, Warnings: 1},
		warnedButEdited: {Readings: 1, Current: 1, Warnings: 1},
	}
	for id, want := range wantCounts {
		if got := before[id]; got.Summary != want || !got.CurrentCycle {
			t.Errorf("before the reset, %s: summary %+v, current_cycle %v; want %+v in the current cycle",
				id, got.Summary, got.CurrentCycle, want)
		}
	}
	if o := h.getObservation(token, conflicting); o.Readings[0].Status != "conflict" {
		t.Errorf("GET %s: reading status %s, want conflict", conflicting, o.Readings[0].Status)
	}

	// The 14:00 reset: nothing is written, yet every reading expires.
	h.clock.Set(time.Date(2026, 11, 30, 14, 0, 0, 0, time.UTC))

	after := byID("")
	wantCounts = map[string]counts{
		agreeing:        {Readings: 1, Expired: 1},
		conflicting:     {Readings: 1, Expired: 1},
		rejected:        {Readings: 2, Expired: 1, Rejected: 1},
		warned:          {Readings: 1, Expired: 1, Warnings: 1},
		warnedButEdited: {Readings: 1, Expired: 1, Warnings: 1},
	}
	for id, want := range wantCounts {
		if got := after[id]; got.Summary != want || got.CurrentCycle {
			t.Errorf("after the reset, %s: summary %+v, current_cycle %v; want %+v outside the current cycle",
				id, got.Summary, got.CurrentCycle, want)
		}
	}
	if got := h.listed(token, "?cycle=current"); len(got) != 0 {
		t.Errorf("after the reset, cycle=current = %v, want none", got)
	}
	o := h.getObservation(token, conflicting)
	if o.CurrentCycle || o.Readings[0].Status != "expired" || o.Summary != (counts{Readings: 1, Expired: 1}) {
		t.Errorf("GET %s after the reset: current_cycle %v, status %s, summary %+v; want an expired reading",
			conflicting, o.CurrentCycle, o.Readings[0].Status, o.Summary)
	}
}

// wantNeedsReview fails the test unless exactly the observations want need a
// review, and exactly the observations others don't, each newest first.
func (h *harness) wantNeedsReview(when, token string, want, others []string) {
	h.t.Helper()
	if got := h.listed(token, "?needs_review=true"); !slices.Equal(got, want) {
		h.t.Errorf("%s, needs_review=true = %v, want %v", when, got, want)
	}
	if got := h.listed(token, "?needs_review=false"); !slices.Equal(got, others) {
		h.t.Errorf("%s, needs_review=false = %v, want %v", when, got, others)
	}
}

func TestDisagreementsAndRejectedReadingsOfTheCurrentCycleNeedAReview(t *testing.T) {
	h := newHarness(t)
	token := h.createAlliance("Northern Traders").memberToken()
	tick := func() { h.clock.Set(h.clock.Now().Add(time.Minute)) }
	withRejected := resultDoc(rejectedReading(ocrReading("Lisbon", "Gold", 1, 92, 100, 0.9), "implausible"))

	h.clock.Set(time.Date(2026, 11, 30, 10, 0, 0, 0, time.UTC)) // the 08:00–11:00 cycle
	old := h.process(token, withRejected)
	h.clock.Set(startTime)
	agreeing := h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 100, 0.9)))
	tick()
	conflicting := h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 430, 86, 100, 0.5)))
	tick()
	rejected := h.process(token, withRejected)
	tick()
	warned := h.process(token, resultDoc(
		withWarnings(ocrReading("Lisbon", "Pearls", 712, 95, 10, 0.9), "stock_implausible")))
	tick()
	queued := h.uploadOne(token, pngFile("waiting.png"))

	h.wantNeedsReview("before the reset", token, []string{rejected, conflicting}, []string{queued, warned, agreeing, old})
	byID := "&id=" + conflicting + "&id=" + warned + "&id=" + old
	if got := h.listed(token, "?needs_review=true"+byID); !slices.Equal(got, []string{conflicting}) {
		t.Errorf("needs_review=true with ids = %v, want only %s", got, conflicting)
	}
	if got := h.listed(token, "?needs_review=false"+byID); !slices.Equal(got, []string{warned, old}) {
		t.Errorf("needs_review=false with ids = %v, want only %s and %s", got, warned, old)
	}

	h.clock.Set(time.Date(2026, 11, 30, 14, 0, 0, 0, time.UTC)) // the reset

	h.wantNeedsReview("after the reset", token, []string{}, []string{queued, warned, rejected, conflicting, agreeing, old})
}

func TestAnObservationNeedsAReviewUntilAllItsOpenReadingsAreEdited(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// The admin has edited both readings, so the uploader's edits can't win.
	settled := h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 440, 88, 100, 0.9), // 88 % of 500
		ocrReading("Seville", "Dye", 285, 95, 100, 0.9),     // 95 % of 300
	))
	h.mustPatch(a.adminToken(), settled, map[string]any{"readings": []any{
		map[string]any{"id": "r_01", "stock": 90}, map[string]any{"id": "r_02", "stock": 90},
	}})
	h.clock.Set(startTime.Add(time.Minute))
	id, editToken := h.processEditable(token, resultDoc(
		ocrReading("Seville", "Tobacco", 430, 86, 100, 0.9),
		ocrReading("Seville", "Dye", 270, 90, 100, 0.9),
		rejectedReading(ocrReading("Lisbon", "Dye", 1, 95, 100, 0.9), "implausible"),
	))
	edit := func(reading map[string]any) counts {
		t.Helper()
		return h.mustPatch(editToken, id, map[string]any{"readings": []any{reading}}).Summary
	}
	h.wantNeedsReview("before the edits", token, []string{id}, []string{settled})

	edit(map[string]any{"id": "r_03", "price": 285})
	edit(map[string]any{"id": "r_01", "stock": 80})
	h.wantNeedsReview("with one open disagreement", token, []string{id}, []string{settled})

	// An edited reading can still disagree, and is counted as before.
	if got, want := edit(map[string]any{"id": "r_02", "stock": 80}), (counts{Readings: 3, Current: 1, Conflict: 2}); got != want {
		t.Errorf("summary = %+v, want %+v", got, want)
	}
	h.wantNeedsReview("with all readings edited", token, []string{}, []string{id, settled})
}

// allPages follows next_cursor from the page of query at cursor (empty for
// the first page) and returns the ids of every page, and the number of
// pages.
func (h *harness) allPages(token, query, cursor string) ([]string, int) {
	h.t.Helper()
	var ids []string
	pages := 0
	next := query
	if cursor != "" {
		next += "&cursor=" + url.QueryEscape(cursor)
	}
	for {
		l := h.listObservations(token, next)
		pages++
		ids = append(ids, l.ids()...)
		if l.NextCursor == nil {
			return ids, pages
		}
		if pages > 50 {
			h.t.Fatalf("GET /observations%s: still more pages after 50", query)
		}
		next = query + "&cursor=" + url.QueryEscape(*l.NextCursor)
	}
}

func TestPagesHoldEveryObservationExactlyOnce(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Files of one request share their upload time, so the order has to
	// break ties.
	batch := h.uploadInOrder(token, manyFiles("batch", 5)...)
	h.clock.Set(startTime.Add(time.Minute))
	single := h.uploadOne(token, pngFile("single.png"))
	h.clock.Set(startTime.Add(2 * time.Minute))
	pair := h.uploadInOrder(token, manyFiles("pair", 2)...)

	all := h.listed(token, "?limit=200")
	if len(all) != 8 {
		t.Fatalf("one page of 200 = %v, want all 8 observations", all)
	}
	if !equalSets(all[:2], pair) || all[2] != single || !equalSets(all[3:], batch) {
		t.Errorf("order = %v, want the pair %v, then %s, then the batch %v: newest capture first", all, pair, single, batch)
	}
	if def := h.listed(token, ""); !slices.Equal(def, all) {
		t.Errorf("default page = %v, want all 8 (the default limit is 50)", def)
	}

	for _, limit := range []int{1, 2, 3, 4, 7, 8} {
		got, pages := h.allPages(token, fmt.Sprintf("?limit=%d", limit), "")
		if !slices.Equal(got, all) {
			t.Errorf("limit %d: pages hold %v, want %v", limit, got, all)
		}
		if want := (8 + limit - 1) / limit; pages != want {
			t.Errorf("limit %d: %d pages, want %d", limit, pages, want)
		}
	}

	// A cursor keeps working when the list changes: new uploads land
	// before it, so the following pages hold the rest exactly once.
	first := h.listObservations(token, "?limit=3")
	h.clock.Set(startTime.Add(3 * time.Minute))
	h.uploadOne(token, pngFile("later.png"))
	rest, _ := h.allPages(token, "?limit=3", *first.NextCursor)
	if !slices.Equal(append(first.ids(), rest...), all) {
		t.Errorf("pages around a new upload = %v + %v, want %v", first.ids(), rest, all)
	}

	// Filters and the cursor work together.
	got, _ := h.allPages(token, "?limit=2&id="+batch[0]+"&id="+batch[3]+"&id="+single, "")
	if want := []string{single}; !slices.Equal(got[:1], want) || len(got) != 3 || !equalSets(got[1:], []string{batch[0], batch[3]}) {
		t.Errorf("paged id filter = %v, want %s, then %s and %s", got, single, batch[0], batch[3])
	}
}

func TestTheListIsOrderedByCaptureTime(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	taken, _ := h.processEditable(token, resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))
	h.clock.Set(startTime.Add(time.Minute))
	// Uploaded later, but taken earlier: a screenshot from before.
	older, editToken := h.processEditable(token, resultDoc(ocrReading("Seville", "Pearls", 700, 93, 50, 0.95)))
	if got := h.listed(token, ""); !slices.Equal(got, []string{older, taken}) {
		t.Fatalf("before the correction = %v, want %s, then %s: both captured when uploaded", got, older, taken)
	}

	h.mustPatch(editToken, older, map[string]any{"captured_at": "2026-11-30T12:00:00Z"})

	want := []string{taken, older}
	if got := h.listed(token, ""); !slices.Equal(got, want) {
		t.Errorf("order = %v, want %v: newest capture first", got, want)
	}
	if got, pages := h.allPages(token, "?limit=1", ""); !slices.Equal(got, want) || pages != 2 {
		t.Errorf("pages of one = %v in %d pages, want %v in 2", got, pages, want)
	}
}

// csvRows parses a CSV response.
func csvRows(t *testing.T, r response) [][]string {
	t.Helper()
	if r.status != 200 {
		t.Fatalf("status %d, body %s; want 200", r.status, r.body)
	}
	if ct := r.header.Get("Content-Type"); !strings.HasPrefix(ct, "text/csv") {
		t.Errorf("Content-Type = %q, want text/csv", ct)
	}
	rows, err := csv.NewReader(bytes.NewReader(r.body)).ReadAll()
	if err != nil {
		t.Fatalf("parsing CSV %s: %v", r.body, err)
	}
	return rows
}

func TestObservationsAsCSV(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	done := h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 100, 0.9),
		withWarnings(ocrReading("Lisbon", "Pearls", 712, 95, 10, 0.9), "stock_implausible"),
		rejectedReading(ocrReading("Lisbon", "Gold", 1, 92, 100, 0.9), "implausible"),
	))
	h.markEdited(done, "admin")
	h.clock.Set(startTime.Add(time.Minute))
	queued := h.uploadOne(token, pngFile("=1+2.png"))

	header := []string{"id", "kind", "status", "file_name", "uploaded_at", "captured_at", "current_cycle",
		"cities", "readings", "current", "conflict", "rejected", "warnings", "edited_by"}
	want := [][]string{
		header,
		{queued, "image", "queued", "'=1+2.png", "2026-11-30T12:35:00Z", "2026-11-30T12:35:00Z",
			"true", "", "0", "0", "0", "0", "0", ""},
		{done, "image", "done", "shot.png", "2026-11-30T12:34:00Z", "2026-11-30T12:34:00Z",
			"true", "Seville;Lisbon", "3", "2", "0", "1", "1", "admin"},
	}
	for _, req := range []request{
		{method: "GET", path: "/observations?format=csv", bearer: token},
		{method: "GET", path: "/observations", bearer: token, header: http.Header{"Accept": {"text/csv"}}},
		{method: "GET", path: "/observations?format=csv&token=" + token},
		// CSV is a download of the whole list, not a page.
		{method: "GET", path: "/observations?format=csv&limit=1", bearer: token},
		{method: "GET", path: "/observations?format=csv&limit=500", bearer: token},
	} {
		if got := csvRows(t, h.do(req)); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: CSV = %q, want %q", req.path, got, want)
		}
	}

	filtered := csvRows(t, h.do(request{method: "GET", path: "/observations?format=csv&status=done", bearer: token}))
	if len(filtered) != 2 || filtered[1][0] != done {
		t.Errorf("CSV with status=done = %q, want the header and %s", filtered, done)
	}
	for _, accept := range []string{"application/json", "*/*", "text/csv;q=0.5, application/json"} {
		r := h.do(request{method: "GET", path: "/observations", bearer: token, header: http.Header{"Accept": {accept}}})
		if ct := r.header.Get("Content-Type"); r.status != 200 || ct != "application/json" {
			t.Errorf("Accept %s: status %d, Content-Type %q; want JSON", accept, r.status, ct)
		}
	}
	r := h.do(request{method: "GET", path: "/observations?format=json", bearer: token, header: http.Header{"Accept": {"text/csv"}}})
	if ct := r.header.Get("Content-Type"); ct != "application/json" {
		t.Errorf("format=json with Accept text/csv: Content-Type %q, want JSON: the parameter decides", ct)
	}
}
