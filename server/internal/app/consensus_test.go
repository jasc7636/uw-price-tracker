package app_test

import (
	"maps"
	"net/http"
	"reflect"
	"testing"
	"time"
)

// at returns the harness start time moved by d. Files uploaded without
// capture metadata are captured at the upload time, so setting the clock
// before an upload sets the capture time.
func at(d time.Duration) time.Time { return startTime.Add(d) }

// withStock returns the reading with its stock set to value (nil: no stock
// read).
func withStock(reading map[string]any, value any) map[string]any {
	r := maps.Clone(reading)
	if value == nil {
		r["stock"] = nil
	} else {
		r["stock"] = extracted(value, "x", 0.9)
	}
	return r
}

// withConfidences returns the reading with its price and percentage read
// with different confidences.
func withConfidences(reading map[string]any, priceConf, pctConf float64) map[string]any {
	r := maps.Clone(reading)
	price, pct := reading["price"].(map[string]any), reading["price_pct"].(map[string]any)
	r["price"] = extracted(price["value"], price["raw"].(string), priceConf)
	r["price_pct"] = extracted(pct["value"], pct["raw"].(string), pctConf)
	return r
}

// onlyPrice returns the one price of l, failing the test unless there is
// exactly one.
func onlyPrice(t *testing.T, l priceList) price {
	t.Helper()
	if len(l.Prices) != 1 {
		t.Fatalf("prices = %+v, want exactly one", l.Prices)
	}
	return l.Prices[0]
}

func ref(observationID, readingID string) *readingRef {
	return &readingRef{ObservationID: observationID, ReadingID: readingID}
}

func deref[T any](p *T) any {
	if p == nil {
		return nil
	}
	return *p
}

// edit changes reading r_01 of the observation to price and percentage at
// the clock time d, with token.
func (h *harness) edit(d time.Duration, token, id string, price, pct int) {
	h.t.Helper()
	h.clock.Set(at(d))
	h.mustPatch(token, id, map[string]any{
		"readings": []any{map[string]any{"id": "r_01", "price": price, "price_pct": pct}},
	})
}

func TestAnAdminEditBeatsAnUploaderEditBeatsAnyNumberOfOCRReadings(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	ocr := ocrReading("Seville", "Tobacco", 412, 88, 100, 0.99)
	older, olderEdit := h.processEditable(token, resultDoc(ocr))
	h.clock.Set(at(time.Minute))
	newer, newerEdit := h.processEditable(token, resultDoc(ocr))
	h.clock.Set(at(2 * time.Minute))
	other := h.process(token, resultDoc(ocr))
	for i := range 5 {
		h.clock.Set(at(time.Duration(3+i) * time.Minute))
		h.process(token, resultDoc(ocr))
	}

	check := func(step string, wantPrice int, wantEditor string, wantSource *readingRef) {
		t.Helper()
		p := onlyPrice(t, h.prices(token, ""))
		if p.Price != wantPrice || p.PricePct != 88 || deref(p.EditedBy) != wantEditor ||
			!reflect.DeepEqual(p.PriceSource, wantSource) || p.Readings != 8 || !p.Conflict {
			t.Errorf("%s: price %d at %d%%, edited_by %v, source %+v, %d readings, conflict %v; "+
				"want %d at 88%%, edited_by %s, source %+v, 8 readings in conflict",
				step, p.Price, p.PricePct, deref(p.EditedBy), p.PriceSource, p.Readings, p.Conflict,
				wantPrice, wantEditor, wantSource)
		}
	}

	// One uploader edit beats seven agreeing, confident OCR readings.
	h.edit(10*time.Minute, newerEdit, newer, 440, 88)
	check("one uploader edit", 440, "uploader", ref(newer, "r_01"))
	if s := h.getObservation(token, other).Readings[0].Status; s != "conflict" {
		t.Errorf("an OCR reading that disagrees with the edit has status %s, want conflict", s)
	}

	// The most recently edited one wins, not the most recently captured.
	h.edit(11*time.Minute, olderEdit, older, 438, 88)
	check("a newer uploader edit of an older capture", 438, "uploader", ref(older, "r_01"))

	// An admin edit beats the uploader's, also a later one.
	h.edit(12*time.Minute, a.adminToken(), other, 442, 88)
	check("an admin edit", 442, "admin", ref(other, "r_01"))
	h.edit(13*time.Minute, newerEdit, newer, 440, 88)
	check("an uploader edit after the admin's", 442, "admin", ref(other, "r_01"))

	// Among admin edits the newest wins too.
	h.edit(14*time.Minute, a.adminToken(), older, 440, 88)
	check("a newer admin edit", 440, "admin", ref(older, "r_01"))
}

func TestTheVoteWeighsEachReadingByItsLowerConfidence(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	won := h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 415, 88, 100, 0.5),
		ocrReading("Lisbon", "Tobacco", 415, 88, 100, 0.5),
	))
	// 412/88 is read with one confidence high and the other low: weight
	// 0.3, not 0.9 or 0.6, whichever of the two is low. Captured later, so
	// that a tie wouldn't explain the result.
	h.clock.Set(at(time.Minute))
	h.process(token, resultDoc(
		withConfidences(ocrReading("Seville", "Tobacco", 412, 88, 100, 0), 0.9, 0.3),
		withConfidences(ocrReading("Lisbon", "Tobacco", 412, 88, 100, 0), 0.3, 0.9),
	))

	l := h.prices(token, "")

	if len(l.Prices) != 2 {
		t.Fatalf("prices = %+v, want Lisbon and Seville", l.Prices)
	}
	for i, p := range l.Prices {
		want := ref(won, []string{"r_02", "r_01"}[i])
		if p.Price != 415 || !reflect.DeepEqual(p.PriceSource, want) || p.EditedBy != nil {
			t.Errorf("%s: price %d from %+v, edited_by %v; want 415 from %+v: weight 0.5 beats 0.3",
				p.City, p.Price, p.PriceSource, deref(p.EditedBy), want)
		}
	}
}

func TestAVoteTieGoesToThePairCapturedMostRecently(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// In Seville the newer pair has the higher price, in Lisbon the lower,
	// so that only the capture time decides. Each pair weighs 0.5 in all.
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 100, 0.25),
		ocrReading("Lisbon", "Tobacco", 415, 88, 100, 0.25),
	))
	h.clock.Set(at(time.Minute))
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 100, 0.25),
		ocrReading("Lisbon", "Tobacco", 415, 88, 100, 0.25),
	))
	h.clock.Set(at(2 * time.Minute))
	newest := h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 415, 88, 100, 0.5),
		ocrReading("Lisbon", "Tobacco", 412, 88, 100, 0.5),
	))

	l := h.prices(token, "")

	if len(l.Prices) != 2 {
		t.Fatalf("prices = %+v, want Lisbon and Seville", l.Prices)
	}
	lisbon, seville := l.Prices[0], l.Prices[1]
	if seville.Price != 415 || !reflect.DeepEqual(seville.PriceSource, ref(newest, "r_01")) {
		t.Errorf("Seville: %d from %+v, want 415 from the newest capture %s", seville.Price, seville.PriceSource, newest)
	}
	if lisbon.Price != 412 || !reflect.DeepEqual(lisbon.PriceSource, ref(newest, "r_02")) {
		t.Errorf("Lisbon: %d from %+v, want 412 from the newest capture %s", lisbon.Price, lisbon.PriceSource, newest)
	}
	if seville.CapturedAt != "2026-11-30T12:36:00Z" || !seville.Conflict || seville.Readings != 3 {
		t.Errorf("Seville captured_at %s, conflict %v, %d readings; want 12:36, in conflict, 3 readings",
			seville.CapturedAt, seville.Conflict, seville.Readings)
	}
}

func TestThePriceSourceIsTheMostConfidentAgreeingReading(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.7)))
	h.clock.Set(at(time.Minute))
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.9)))
	h.clock.Set(at(3 * time.Minute))
	newest := h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.9)))
	h.clock.Set(at(2 * time.Minute))
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.9)))
	// More confident, but it doesn't agree.
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 415, 88, 100, 0.95)))

	p := onlyPrice(t, h.prices(token, ""))

	if p.Price != 412 || !reflect.DeepEqual(p.PriceSource, ref(newest, "r_01")) {
		t.Errorf("price %d from %+v, want 412 from %s: the newest of the most confident agreeing readings",
			p.Price, p.PriceSource, newest)
	}
	if p.CapturedAt != "2026-11-30T12:37:00Z" {
		t.Errorf("captured_at = %s, want 12:37, the newest agreeing capture", p.CapturedAt)
	}
}

func TestStockComesFromTheNewestCaptureAndTheHighestEditedValue(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	tobacco := ocrReading("Seville", "Tobacco", 440, 88, 0, 0.9)
	first, firstEdit := h.processEditable(token, resultDoc(withStock(tobacco, 500)))
	h.clock.Set(at(2 * time.Minute))
	second := h.process(token, resultDoc(withStock(tobacco, 300)))
	h.clock.Set(at(4 * time.Minute))
	h.process(token, resultDoc(withStock(tobacco, nil))) // newest, but without a stock

	// An edit of the oldest reading changes only its own value.
	h.clock.Set(at(10 * time.Minute))
	h.mustPatch(firstEdit, first, map[string]any{"readings": []any{map[string]any{"id": "r_01", "stock": 900}}})

	p := onlyPrice(t, h.prices(token, ""))
	if deref(p.CurrentStock) != 300 || !reflect.DeepEqual(p.CurrentStockSource, ref(second, "r_01")) {
		t.Errorf("current_stock %v from %+v, want 300 from %s, the newest capture with a stock",
			deref(p.CurrentStock), p.CurrentStockSource, second)
	}
	if deref(p.MaxStock) != 900 || !reflect.DeepEqual(p.MaxStockSource, ref(first, "r_01")) {
		t.Errorf("max_stock %v from %+v, want the edited 900 from %s", deref(p.MaxStock), p.MaxStockSource, first)
	}

	// Sold out is a stock too.
	h.clock.Set(at(6 * time.Minute))
	soldOut := h.process(token, resultDoc(withStock(tobacco, 0)))
	p = onlyPrice(t, h.prices(token, ""))
	if deref(p.CurrentStock) != 0 || !reflect.DeepEqual(p.CurrentStockSource, ref(soldOut, "r_01")) ||
		deref(p.MaxStock) != 900 {
		t.Errorf("current_stock %v from %+v, max_stock %v; want sold out (0) from %s, max_stock still 900",
			deref(p.CurrentStock), p.CurrentStockSource, deref(p.MaxStock), soldOut)
	}
}

func TestWithoutAStockTheStockSourcesAreNull(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.process(a.memberToken(), resultDoc(withStock(ocrReading("Seville", "Tobacco", 412, 88, 0, 0.9), nil)))

	p := onlyPrice(t, h.prices(a.memberToken(), ""))

	if p.CurrentStock != nil || p.MaxStock != nil || p.CurrentStockSource != nil || p.MaxStockSource != nil {
		t.Errorf("stocks %v / %v from %+v / %+v, want all null", deref(p.CurrentStock), deref(p.MaxStock),
			p.CurrentStockSource, p.MaxStockSource)
	}
	if !reflect.DeepEqual(p.PriceSource, ref(id, "r_01")) {
		t.Errorf("price_source = %+v, want %s r_01", p.PriceSource, id)
	}
	r := h.do(request{method: "GET", path: "/prices", bearer: a.memberToken()})
	var raw struct {
		Prices []map[string]any `json:"prices"`
	}
	r.json(t, &raw)
	for _, field := range []string{"current_stock", "max_stock", "current_stock_source", "max_stock_source", "edited_by"} {
		if v, ok := raw.Prices[0][field]; !ok || v != nil {
			t.Errorf("%s = %v (present %v), want null", field, v, ok)
		}
	}
}

func TestPricesDisappearAtTheResetWithoutAnyWrite(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	h.clock.Set(time.Date(2026, 11, 30, 13, 59, 59, 0, time.UTC))
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.9)))
	if l := h.prices(token, ""); len(l.Prices) != 1 || l.ValidUntil != "2026-11-30T14:00:00Z" {
		t.Errorf("before the reset: %d prices valid until %s, want 1 until 14:00", len(l.Prices), l.ValidUntil)
	}

	h.clock.Set(time.Date(2026, 11, 30, 14, 0, 0, 0, time.UTC))
	if l := h.prices(token, ""); len(l.Prices) != 0 || l.ValidUntil != "2026-11-30T17:00:00Z" {
		t.Errorf("at the reset: %d prices valid until %s, want none until 17:00", len(l.Prices), l.ValidUntil)
	}
}

func TestThe2000CycleLastsUntil0800TheNextDay(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	h.clock.Set(time.Date(2026, 11, 30, 19, 59, 59, 0, time.UTC)) // the 17:00 cycle
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 400, 80, 100, 0.99)))
	h.clock.Set(time.Date(2026, 11, 30, 20, 0, 0, 0, time.UTC))
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.5)))
	h.clock.Set(time.Date(2026, 12, 1, 3, 0, 0, 0, time.UTC)) // after midnight, same cycle
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.5)))

	h.clock.Set(time.Date(2026, 12, 1, 7, 59, 59, 0, time.UTC))
	p := onlyPrice(t, h.prices(token, ""))
	if p.Price != 412 || p.Readings != 2 || p.Conflict {
		t.Errorf("at 07:59:59: %d from %d readings, conflict %v; want 412 from both 20:00-cycle readings only",
			p.Price, p.Readings, p.Conflict)
	}
	if l := h.prices(token, ""); l.ValidUntil != "2026-12-01T08:00:00Z" {
		t.Errorf("valid_until = %s, want 2026-12-01T08:00:00Z", l.ValidUntil)
	}

	h.clock.Set(time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC))
	if l := h.prices(token, ""); len(l.Prices) != 0 || l.ValidUntil != "2026-12-01T11:00:00Z" {
		t.Errorf("at 08:00: %d prices valid until %s, want none until 11:00", len(l.Prices), l.ValidUntil)
	}
}

func TestPricesAsCSV(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	low := h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 45812, 0.9),
		withStock(ocrReading("Lisbon", "Pearls", 712, 95, 0, 0.9), nil),
	))
	h.clock.Set(at(time.Minute))
	high, edit := h.processEditable(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 52000, 0.8)))
	h.clock.Set(at(2 * time.Minute))
	h.mustPatch(edit, high, map[string]any{"readings": []any{map[string]any{"id": "r_01", "price": 440}}})
	h.clock.Set(at(3 * time.Minute))
	newest := h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 415, 88, 45000, 0.99)))

	want := [][]string{
		{"city", "item", "price", "price_pct", "max_stock", "current_stock", "captured_at", "readings", "conflict",
			"edited_by", "price_source_observation_id", "current_stock_source_observation_id",
			"max_stock_source_observation_id"},
		{"Lisbon", "Pearls", "712", "95", "", "", "2026-11-30T12:34:00Z", "1", "false", "", low, "", ""},
		{"Seville", "Tobacco", "440", "88", "52000", "45000", "2026-11-30T12:35:00Z", "3", "true", "uploader",
			high, newest, high},
	}
	for _, req := range []request{
		{method: "GET", path: "/prices?format=csv", bearer: token},
		{method: "GET", path: "/prices", bearer: token, header: http.Header{"Accept": {"text/csv"}}},
	} {
		if got := csvRows(t, h.do(req)); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: CSV = %q, want %q", req.path, got, want)
		}
	}
	if got := csvRows(t, h.do(request{method: "GET", path: "/prices?format=csv&city=Lisbon", bearer: token})); len(got) != 2 ||
		got[1][0] != "Lisbon" {
		t.Errorf("CSV with city=Lisbon = %q, want the header and Lisbon", got)
	}
	r := h.do(request{method: "GET", path: "/prices?format=xml", bearer: token})
	wantProblem(t, r, http.StatusBadRequest)
}

func TestAllianceStatsCoverTheCurrentCycle(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	h.clock.Set(time.Date(2026, 11, 30, 10, 0, 0, 0, time.UTC)) // the 08:00 cycle
	h.process(token, resultDoc(ocrReading("Porto", "Gold", 900, 100, 10, 0.9)))
	h.clock.Set(at(0))
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 100, 0.9),
		ocrReading("Seville", "Pearls", 712, 95, 10, 0.9),
		rejectedReading(ocrReading("Genoa", "Gold", 1, 92, 100, 0.9), "implausible"),
	))
	h.clock.Set(at(time.Minute))
	h.process(token, resultDoc(ocrReading("Lisbon", "Tobacco", 410, 82, 100, 0.9), ocrReading("Seville", "Pearls", 715, 95, 10, 0.5)))
	h.clock.Set(at(2 * time.Minute))
	h.uploadOne(token, pngFile("waiting.png"))
	h.clock.Set(at(3 * time.Minute))
	h.uploadOne(token, pngFile("working.png"))
	h.worker().mustClaim()
	h.createAlliance("Someone Else")

	r := h.do(request{method: "GET", path: "/alliances", bearer: token})
	var got alliance
	r.json(t, &got)

	want := map[string]any{
		"cities_with_prices":      2.0, // Seville and Lisbon; Porto's price is from the last cycle, Genoa's rejected
		"prices":                  3.0,
		"conflicts":               1.0, // Seville Pearls
		"observations":            4.0, // captured in this cycle, whatever their status
		"observations_processing": 2.0, // of those, queued or processing
		"last_upload_at":          "2026-11-30T12:37:00Z",
	}
	if !reflect.DeepEqual(got.Stats, want) {
		t.Errorf("stats = %v, want %v", got.Stats, want)
	}

	h.clock.Set(time.Date(2026, 11, 30, 14, 0, 0, 0, time.UTC))
	r = h.do(request{method: "GET", path: "/alliances", bearer: a.adminToken()})
	r.json(t, &got)
	want = map[string]any{
		"cities_with_prices": 0.0, "prices": 0.0, "conflicts": 0.0, "observations": 0.0,
		"observations_processing": 0.0, "last_upload_at": "2026-11-30T12:37:00Z",
	}
	if !reflect.DeepEqual(got.Stats, want) {
		t.Errorf("after the reset: stats = %v, want %v", got.Stats, want)
	}
}
