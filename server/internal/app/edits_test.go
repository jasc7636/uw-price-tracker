package app_test

import (
	"context"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestAnUploadGetsOneEditTokenForItsNewFiles(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	known := pngFile("known.png")
	h.uploadOne(a.memberToken(), known)

	fresh := pngFile("fresh.png")
	r := h.upload(a.memberToken(), fresh, known, pngFile("second.png"), fresh, uploadFile{name: "notes.txt", data: []byte("hello")})

	if r.status != http.StatusAccepted {
		t.Fatalf("status = %d, want 202; body %s", r.status, r.body)
	}
	var res uploadResult
	r.json(t, &res)
	if res.EditToken == nil || !strings.HasPrefix(*res.EditToken, "uwe_") {
		t.Fatalf("edit_token = %v, want an edit token; body %s", res.EditToken, r.body)
	}
	wantEditable := []bool{true, false, true, false} // new, already known, new, copy within the request
	for i, want := range wantEditable {
		got := res.Observations[i]
		if got.Editable == nil || *got.Editable != want {
			t.Errorf("%s (#%d): editable = %v, want %v", got.File, i, got.Editable, want)
		}
	}
	if e := res.Observations[4].Editable; e != nil && *e {
		t.Errorf("the rejected file is editable")
	}
}

func TestAnUploadWithoutNewFilesHasNoEditToken(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	known := pngFile("known.png")
	h.uploadOne(a.memberToken(), known)

	r := h.upload(a.memberToken(), known)

	if r.status != http.StatusAccepted {
		t.Fatalf("status = %d, want 202; body %s", r.status, r.body)
	}
	var res uploadResult
	r.json(t, &res)
	if res.EditToken != nil {
		t.Errorf("edit_token = %q, want none: nothing new was accepted", *res.EditToken)
	}
	if strings.Contains(string(r.body), "edit_token") {
		t.Errorf("body %s mentions edit_token, want it left out", r.body)
	}
}

// processEditable is processFile for a screenshot.
func (h *harness) processEditable(token string, doc map[string]any) (id, editToken string) {
	h.t.Helper()
	return h.processFile(token, pngFile("shot.png"), doc)
}

// processFile uploads f, lets a worker complete its job with doc and returns
// the observation id with the upload's edit token.
func (h *harness) processFile(token string, f uploadFile, doc map[string]any) (id, editToken string) {
	h.t.Helper()
	r := h.upload(token, f)
	var res uploadResult
	r.json(h.t, &res)
	if r.status != http.StatusAccepted || res.EditToken == nil {
		h.t.Fatalf("upload: status %d, body %s; want 202 with an edit token", r.status, r.body)
	}
	id = res.Observations[0].ID
	w := h.worker()
	job := w.mustClaim()
	if job.ObservationID != id || !w.complete(job, doc) {
		h.t.Fatalf("completing the job of %s failed", id)
	}
	return id, *res.EditToken
}

// patch sends PATCH /observations/{id} with body and token.
func (h *harness) patch(token, id string, body any) response {
	h.t.Helper()
	return h.do(request{method: "PATCH", path: "/observations/" + id, bearer: token, body: body})
}

// mustPatch patches and fails the test unless the answer is 200 with the
// observation.
func (h *harness) mustPatch(token, id string, body any) observation {
	h.t.Helper()
	r := h.patch(token, id, body)
	if r.status != http.StatusOK {
		h.t.Fatalf("PATCH /observations/%s: status %d, body %s", id, r.status, r.body)
	}
	var o observation
	r.json(h.t, &o)
	return o
}

// readingByID returns the observation's reading with the id, or nil.
func (o observation) readingByID(id string) *reading {
	for i := range o.Readings {
		if o.Readings[i].ID == id {
			return &o.Readings[i]
		}
	}
	return nil
}

func TestTheUploaderCorrectsAReadingWithTheEditToken(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 120, 0.95),
		ocrReading("Seville", "Pearls", 712, 95, 30, 0.9),
	))
	h.clock.Set(startTime.Add(5 * time.Minute))

	o := h.mustPatch(editToken, id, map[string]any{
		"readings": []any{map[string]any{"id": "r_01", "price": 440, "price_pct": 88, "stock": 0}},
	})

	r := o.readingByID("r_01")
	if r == nil {
		t.Fatalf("readings = %+v, want r_01", o.Readings)
	}
	if r.Price.Value != 440.0 || r.PricePct.Value != 88.0 || r.Stock.Value != 0.0 {
		t.Errorf("r_01 = price %v, percentage %v, stock %v; want 440, 88, 0", r.Price.Value, r.PricePct.Value, r.Stock.Value)
	}
	// Only the value changes: what the OCR read stays.
	if r.Price.Raw == nil || *r.Price.Raw != "412 88%" || r.Price.Confidence == nil || *r.Price.Confidence != 0.95 ||
		r.Price.Engine == nil || *r.Price.Engine != "tessdata_fast" {
		t.Errorf("r_01 price = %+v, want the OCR's raw text, confidence and engine kept", r.Price)
	}
	if r.EditedBy == nil || *r.EditedBy != "uploader" || r.EditedAt == nil || *r.EditedAt != "2026-11-30T12:39:00Z" {
		t.Errorf("r_01 edited by %v at %v, want uploader at 2026-11-30T12:39:00Z", r.EditedBy, r.EditedAt)
	}
	if other := o.readingByID("r_02"); other == nil || other.EditedBy != nil || other.Price.Value != 712.0 {
		t.Errorf("r_02 = %+v, want it unchanged", other)
	}
	if o.EditedBy == nil || *o.EditedBy != "uploader" {
		t.Errorf("observation edited_by = %v, want uploader", o.EditedBy)
	}
	if got := h.getObservation(a.memberToken(), id).readingByID("r_01"); got == nil || got.Price.Value != 440.0 {
		t.Errorf("GET after the edit: r_01 = %+v, want price 440", got)
	}
}

// confirm sends an update of reading r_01 with the values it already has, at
// the clock time d, with token, and returns the reading.
func (h *harness) confirm(d time.Duration, token, id string, same map[string]any) *reading {
	h.t.Helper()
	h.clock.Set(at(d))
	return h.mustPatch(token, id, map[string]any{"readings": []any{same}}).readingByID("r_01")
}

func TestConfirmingAReadingLetsItsPriceWinAgainstASurerOne(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	unsure, unsureEdit := h.processEditable(token, resultDoc(ocrReading("Seville", "Tobacco", 430, 86, 120, 0.5)))
	h.clock.Set(at(time.Minute))
	surer := h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.99)))
	values := func(price, pct int) map[string]any {
		return map[string]any{"id": "r_01", "city": "Seville", "item": "Tobacco", "price": price, "price_pct": pct, "stock": 120}
	}
	check := func(step string, wantPrice int, wantEditor, wantSource, wantConflict string) {
		t.Helper()
		p := onlyPrice(t, h.prices(token, ""))
		if p.Price != wantPrice || deref(p.EditedBy) != wantEditor || !reflect.DeepEqual(p.PriceSource, ref(wantSource, "r_01")) {
			t.Errorf("%s: price %d, edited_by %v, source %+v; want %d, %s, %s",
				step, p.Price, deref(p.EditedBy), p.PriceSource, wantPrice, wantEditor, wantSource)
		}
		if s := h.getObservation(token, wantSource).Readings[0].Status; s != "current" {
			t.Errorf("%s: the confirmed reading has status %s, want current", step, s)
		}
		if s := h.getObservation(token, wantConflict).Readings[0].Status; s != "conflict" {
			t.Errorf("%s: the other reading has status %s, want conflict", step, s)
		}
	}
	h.wantNeedsReview("before", token, []string{unsure}, []string{surer})

	r := h.confirm(5*time.Minute, unsureEdit, unsure, values(430, 86))

	if deref(r.EditedBy) != "uploader" || deref(r.EditedAt) != "2026-11-30T12:39:00Z" {
		t.Errorf("edited by %v at %v, want uploader at 2026-11-30T12:39:00Z", deref(r.EditedBy), deref(r.EditedAt))
	}
	if r.Price.Value != 430.0 || r.PricePct.Value != 86.0 || r.Stock.Value != 120.0 ||
		deref(r.Price.Raw) != "430 86%" || deref(r.Price.Confidence) != 0.5 {
		t.Errorf("r_01 = price %+v, percentage %v, stock %v; want it as the OCR read it", r.Price, r.PricePct.Value, r.Stock.Value)
	}
	check("the uploader's confirmation", 430, "uploader", unsure, surer)
	h.wantNeedsReview("after the uploader's confirmation", token, []string{surer}, []string{unsure})

	// An admin's confirmation beats the uploader's, also a later one.
	h.confirm(6*time.Minute, a.adminToken(), surer, values(440, 88))
	check("the admin's confirmation", 440, "admin", surer, unsure)
	h.confirm(7*time.Minute, unsureEdit, unsure, values(430, 86))
	check("the uploader's second confirmation", 440, "admin", surer, unsure)
	// Both were edited, so nothing is left to review.
	h.wantNeedsReview("after both confirmations", token, []string{}, []string{surer, unsure})
}

// wantEditedSince checks the refusal of a change because of the reading at
// pointer, which somebody has edited.
func wantEditedSince(t *testing.T, r response, pointer string) {
	t.Helper()
	p := wantProblem(t, r, http.StatusConflict)
	if p.Type != "/problems/reading-edited" || len(p.Errors) != 1 || p.Errors[0].Pointer != pointer {
		t.Errorf("problem = %+v, want /problems/reading-edited at %s", p, pointer)
	}
}

func TestAConfirmationIsRefusedOnceTheReadingWasEdited(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(
		ocrReading("Seville", "Tobacco", 430, 86, 120, 0.5),
		ocrReading("Seville", "Dye", 300, 100, 50, 0.9),
	))
	confirm := map[string]any{"id": "r_01", "price": 430, "price_pct": 86, "if_unedited": true}
	h.mustPatch(a.adminToken(), id, map[string]any{"readings": []any{map[string]any{"id": "r_01", "price": 440, "price_pct": 88}}})

	r := h.patch(editToken, id, map[string]any{"readings": []any{map[string]any{"id": "r_02", "stock": 7}, confirm}})

	wantEditedSince(t, r, "/readings/1")
	o := h.getObservation(a.memberToken(), id)
	if r := o.readingByID("r_01"); r.Price.Value != 440.0 || deref(r.EditedBy) != "admin" {
		t.Errorf("r_01 = price %v by %v, want the admin's 440", r.Price.Value, deref(r.EditedBy))
	}
	if r := o.readingByID("r_02"); r.Stock.Value != 50.0 || r.EditedBy != nil {
		t.Errorf("r_02 = stock %v by %v, want nothing of the change stored", r.Stock.Value, deref(r.EditedBy))
	}
	// A reading that nobody has edited can be confirmed, but only once.
	dye := map[string]any{"readings": []any{map[string]any{"id": "r_02", "stock": 50, "if_unedited": true}}}
	if r := h.mustPatch(editToken, id, dye).readingByID("r_02"); deref(r.EditedBy) != "uploader" {
		t.Errorf("r_02 was edited by %v, want uploader", deref(r.EditedBy))
	}
	wantEditedSince(t, h.patch(editToken, id, dye), "/readings/0")
}

func TestAConfirmationDoesntOverwriteAnEditThatIsJustBeingStored(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 430, 86, 120, 0.5)))
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	// Another edit has the observation's row, as Edit does, and isn't committed.
	conn := connect(t, h.dbURL)
	if _, err := conn.Exec(ctx, `
		BEGIN;
		SELECT FROM observations FOR UPDATE;
		UPDATE readings SET price = 440, price_pct = 88, edited_by = 'admin', edited_at = now()`); err != nil {
		t.Fatal(err)
	}
	answer := make(chan response, 1)
	go func() {
		answer <- h.patch(editToken, id, map[string]any{"readings": []any{
			map[string]any{"id": "r_01", "price": 430, "price_pct": 86, "if_unedited": true},
		}})
	}()
	h.waitForBlockedQuery(ctx)
	if _, err := conn.Exec(ctx, "COMMIT"); err != nil {
		t.Fatal(err)
	}

	wantEditedSince(t, <-answer, "/readings/0")
	if r := h.getObservation(a.memberToken(), id).readingByID("r_01"); r.Price.Value != 440.0 || deref(r.EditedBy) != "admin" {
		t.Errorf("r_01 = price %v by %v, want the admin's 440", r.Price.Value, deref(r.EditedBy))
	}
}

func TestAnEditTokenOnlyCoversItsOwnUpload(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	_, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 120, 0.95)))
	other, _ := h.processEditable(a.memberToken(), resultDoc(ocrReading("Lisbon", "Tobacco", 450, 90, 80, 0.95)))
	change := map[string]any{"readings": []any{map[string]any{"id": "r_01", "stock": 10}}}

	wantProblem(t, h.patch(editToken, other, change), http.StatusForbidden)
	wantProblem(t, h.do(request{method: "DELETE", path: "/observations/" + other, bearer: editToken}), http.StatusForbidden)
	if r := h.getObservation(a.memberToken(), other).readingByID("r_01"); r.Stock.Value != 80.0 {
		t.Errorf("stock = %v, want the other upload unchanged at 80", r.Stock.Value)
	}

	// The admin token works on every observation; the member token on none.
	o := h.mustPatch(a.adminToken(), other, change)
	if r := o.readingByID("r_01"); r.Stock.Value != 10.0 || r.EditedBy == nil || *r.EditedBy != "admin" {
		t.Errorf("after the admin's edit r_01 = %+v, want stock 10 edited by admin", r)
	}
	wantProblem(t, h.patch(a.memberToken(), other, change), http.StatusForbidden)

	// Another alliance's observation isn't found, also with its admin token.
	b := h.createAlliance("Southern Traders")
	wantProblem(t, h.patch(b.adminToken(), other, change), http.StatusNotFound)
}

func TestOneRequestUpdatesDeletesAndAddsReadings(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 120, 0.95),
		ocrReading("Seville", "Pearls", 712, 95, 30, 0.9),
		rejectedReading(ocrReading("Seville", "Dye", 99, 95, 10, 0.6), "implausible"),
	))

	o := h.mustPatch(editToken, id, map[string]any{
		"readings": []any{
			map[string]any{"id": "r_02", "delete": true},
			map[string]any{"id": "r_03", "price": 285}, // 285 is 95 % of Dye's 300
			map[string]any{"city": "Seville", "item": "Cloth", "price": 240, "price_pct": 96, "stock": nil},
		},
	})

	var ids []string
	for _, r := range o.Readings {
		ids = append(ids, r.ID)
	}
	if !slices.Equal(ids, []string{"r_01", "r_03", "a_01"}) {
		t.Fatalf("readings = %v, want r_01, r_03 and the added a_01", ids)
	}
	fixed := o.readingByID("r_03")
	if fixed.Status != "current" || fixed.Reason != nil || fixed.Price.Value != 285.0 {
		t.Errorf("r_03 = %+v (reason %v), want the corrected reading current, no longer rejected", fixed, fixed.Reason)
	}
	added := o.readingByID("a_01")
	if added.City.Value != "Seville" || added.Item.Value != "Cloth" || added.Price.Value != 240.0 ||
		added.PricePct.Value != 96.0 || added.Stock != nil {
		t.Errorf("a_01 = %+v, want Seville Cloth 240 at 96 %% without stock", added)
	}
	if added.Price.Raw != nil || added.Price.Confidence != nil || added.Price.Engine != nil {
		t.Errorf("a_01 price = %+v, want raw, confidence and engine null", added.Price)
	}
	if added.EditedBy == nil || *added.EditedBy != "uploader" || added.EditedAt == nil {
		t.Errorf("a_01 edited by %v at %v, want the uploader now", added.EditedBy, added.EditedAt)
	}
	if want := (counts{Readings: 3, Current: 3}); o.Summary != want {
		t.Errorf("summary = %+v, want %+v", o.Summary, want)
	}

	// Ids of added readings aren't given out again.
	o = h.mustPatch(editToken, id, map[string]any{"readings": []any{
		map[string]any{"id": "a_01", "delete": true},
		map[string]any{"city": "Seville", "item": "Fish", "price": 70, "price_pct": 100},
	}})
	if r := o.readingByID("a_02"); r == nil || o.readingByID("a_01") != nil {
		t.Errorf("readings = %+v, want a_01 deleted and the new reading a_02", o.Readings)
	}
}

func TestValuesThatFailTheRulesAreRefusedWithAPointer(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	noCity := ocrReading("Seville", "Tea Leaves", 450, 100, 5, 0.9)
	noCity["city"] = map[string]any{"value": nil, "raw": "S3V", "confidence": 0.3, "engine": "tessdata_fast"}
	id, editToken := h.processEditable(a.memberToken(), resultDoc(
		ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95), // 88 % of the base price 500
		rejectedReading(noCity, "city_unmatched"),
	))
	before := h.getObservation(a.memberToken(), id)

	cases := []struct {
		name    string
		change  map[string]any
		pointer string
	}{
		{"price that doesn't round to the percentage", map[string]any{"readings": []any{
			map[string]any{"id": "r_01", "price": 450}}}, "/readings/0/price"},
		{"percentage that doesn't fit the price", map[string]any{"readings": []any{
			map[string]any{"id": "r_01", "price_pct": 90}}}, "/readings/0/price_pct"},
		{"percentage outside the plausible range", map[string]any{"readings": []any{
			map[string]any{"id": "r_01", "price": 600, "price_pct": 120}}}, "/readings/0/price_pct"},
		{"price below 1", map[string]any{"readings": []any{
			map[string]any{"id": "r_01", "price": 0}}}, "/readings/0/price"},
		{"implausible stock", map[string]any{"readings": []any{
			map[string]any{"id": "r_01", "stock": 100000}}}, "/readings/0/stock"},
		{"unknown city", map[string]any{"readings": []any{
			map[string]any{"id": "r_01", "city": "Atlantis"}}}, "/readings/0/city"},
		{"unknown good in an added reading", map[string]any{"readings": []any{
			map[string]any{"id": "r_01", "stock": 7},
			map[string]any{"city": "Seville", "item": "Spice", "price": 100, "price_pct": 100}}}, "/readings/1/item"},
		{"a reading that still has no city", map[string]any{"readings": []any{
			map[string]any{"id": "r_02", "stock": 4}}}, "/readings/0/city"},
		{"unknown reading", map[string]any{"readings": []any{
			map[string]any{"id": "r_09", "delete": true}}}, "/readings/0/id"},
		{"the same reading twice", map[string]any{"readings": []any{
			map[string]any{"id": "r_01", "stock": 7},
			map[string]any{"id": "r_01", "delete": true}}}, "/readings/1/id"},
		{"capture time after the upload", map[string]any{"captured_at": "2026-11-30T12:35:00Z",
			"readings": []any{map[string]any{"id": "r_01", "stock": 7}}}, "/captured_at"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p := wantProblem(t, h.patch(editToken, id, c.change), http.StatusUnprocessableEntity)
			if len(p.Errors) == 0 || p.Errors[0].Pointer != c.pointer || p.Errors[0].Detail == "" {
				t.Errorf("errors = %+v, want one pointing at %s", p.Errors, c.pointer)
			}
			if after := h.getObservation(a.memberToken(), id); !reflect.DeepEqual(after, before) {
				t.Errorf("the observation changed:\n%+v\nwant it unchanged:\n%+v", after, before)
			}
		})
	}
}

// The worker's validation tests have the same cases.
func TestAnExactHalfOfAPercentFitsBothPercentagesBesideIt(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Porcelain", 800, 100, 312, 0.95)))

	cases := []struct {
		price, pct int
		fits       bool
	}{
		// 101.5 % of the base price 800 exactly.
		{812, 100, false}, {812, 101, true}, {812, 102, true}, {812, 103, false},
		// 101.375 % and 101.625 %.
		{811, 101, true}, {811, 102, false}, {813, 101, false}, {813, 102, true},
	}
	for _, c := range cases {
		t.Run(fmt.Sprintf("%d at %d %%", c.price, c.pct), func(t *testing.T) {
			r := h.patch(editToken, id, map[string]any{"readings": []any{
				map[string]any{"id": "r_01", "price": c.price, "price_pct": c.pct}}})
			want := http.StatusUnprocessableEntity
			if c.fits {
				want = http.StatusOK
			}
			if r.status != want {
				t.Errorf("status %d, body %s; want %d", r.status, r.body, want)
			}
		})
	}
}

func TestAGoodWithoutABasePriceSkipsThePriceCheck(t *testing.T) {
	h := newHarness(t, "RULES_FILE", unknownPorcelainRules(t))
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 120, 0.95)))

	// Porcelain's base price is unknown (null) in this rules file.
	o := h.mustPatch(editToken, id, map[string]any{"readings": []any{
		map[string]any{"city": "Seville", "item": "Porcelain", "price": 1234, "price_pct": 99},
	}})

	if r := o.readingByID("a_01"); r == nil || r.Price.Value != 1234.0 {
		t.Errorf("readings = %+v, want Porcelain at 1234 added", o.Readings)
	}
}

func TestMalformedChangesAreBadRequests(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 120, 0.95)))

	for name, body := range map[string]any{
		"empty":               map[string]any{},
		"no readings":         map[string]any{"readings": []any{}},
		"only an id":          map[string]any{"readings": []any{map[string]any{"id": "r_01"}}},
		"delete false":        map[string]any{"readings": []any{map[string]any{"id": "r_01", "delete": false}}},
		"delete with a field": map[string]any{"readings": []any{map[string]any{"id": "r_01", "delete": true, "price": 1}}},
		"unknown field":       map[string]any{"readings": []any{map[string]any{"id": "r_01", "weight": 50}}},
		"add without a price": map[string]any{"readings": []any{map[string]any{"city": "Seville", "item": "Dye", "price_pct": 95}}},
		"price as text":       map[string]any{"readings": []any{map[string]any{"id": "r_01", "price": "412"}}},
		"if_unedited false":   map[string]any{"readings": []any{map[string]any{"id": "r_01", "price": 412, "if_unedited": false}}},
		"delete if unedited":  map[string]any{"readings": []any{map[string]any{"id": "r_01", "delete": true, "if_unedited": true}}},
		"null price":          map[string]any{"readings": []any{map[string]any{"id": "r_01", "price": nil}}},
	} {
		t.Run(name, func(t *testing.T) {
			wantProblem(t, h.patch(editToken, id, body), http.StatusBadRequest)
		})
	}
}

func TestChangingTheCaptureTimeMovesReadingsBetweenCycles(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id, editToken := h.processEditable(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 440, 88, 120, 0.95)))
	if l := h.prices(a.memberToken(), ""); len(l.Prices) != 1 {
		t.Fatalf("prices = %+v, want Seville Tobacco", l.Prices)
	}

	// Into the 08:00–11:00 cycle, before the current one.
	o := h.mustPatch(editToken, id, map[string]any{"captured_at": "2026-11-30T10:59:00+00:00"})

	if o.CapturedAt != "2026-11-30T10:59:00Z" || o.CurrentCycle || o.Readings[0].Status != "expired" {
		t.Errorf("observation captured %s, current cycle %v, reading %s; want 10:59, an earlier cycle, expired",
			o.CapturedAt, o.CurrentCycle, o.Readings[0].Status)
	}
	if l := h.prices(a.memberToken(), ""); len(l.Prices) != 0 {
		t.Errorf("prices = %+v, want none: the only reading is from an earlier cycle", l.Prices)
	}

	// And back into the current one.
	o = h.mustPatch(editToken, id, map[string]any{"captured_at": "2026-11-30T11:00:00Z"})

	if !o.CurrentCycle || o.Readings[0].Status != "current" {
		t.Errorf("current cycle %v, reading %s; want the current cycle, current", o.CurrentCycle, o.Readings[0].Status)
	}
	if l := h.prices(a.memberToken(), ""); len(l.Prices) != 1 || l.Prices[0].Price != 440 {
		t.Errorf("prices = %+v, want Seville Tobacco at 440 again", l.Prices)
	}
}

func TestAnObservationBeingProcessedCantBeEdited(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	r := h.upload(a.memberToken(), pngFile("queued.png"))
	var res uploadResult
	r.json(t, &res)
	id := res.Observations[0].ID
	change := map[string]any{"captured_at": "2026-11-30T12:00:00Z"}

	wantProblem(t, h.patch(*res.EditToken, id, change), http.StatusConflict)
	w := h.worker()
	job := w.mustClaim()
	wantProblem(t, h.patch(a.adminToken(), id, change), http.StatusConflict)

	w.complete(job, resultDoc())
	if o := h.mustPatch(*res.EditToken, id, change); o.CapturedAt != "2026-11-30T12:00:00Z" {
		t.Errorf("captured_at = %s, want the change applied once done", o.CapturedAt)
	}
}
