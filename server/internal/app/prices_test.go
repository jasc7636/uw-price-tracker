package app_test

import (
	"testing"
	"time"
)

// price is one entry of GET /prices.
type price struct {
	City               string      `json:"city"`
	Item               string      `json:"item"`
	Price              int         `json:"price"`
	PricePct           int         `json:"price_pct"`
	MaxStock           *int        `json:"max_stock"`
	CurrentStock       *int        `json:"current_stock"`
	CapturedAt         string      `json:"captured_at"`
	Readings           int         `json:"readings"`
	Conflict           bool        `json:"conflict"`
	EditedBy           *string     `json:"edited_by"`
	PriceSource        *readingRef `json:"price_source"`
	CurrentStockSource *readingRef `json:"current_stock_source"`
	MaxStockSource     *readingRef `json:"max_stock_source"`
}

type readingRef struct {
	ObservationID string `json:"observation_id"`
	ReadingID     string `json:"reading_id"`
}

type priceList struct {
	ValidUntil string  `json:"valid_until"`
	Prices     []price `json:"prices"`
}

func (h *harness) prices(token, query string) priceList {
	h.t.Helper()
	r := h.do(request{method: "GET", path: "/prices" + query, bearer: token})
	if r.status != 200 {
		h.t.Fatalf("GET /prices%s: status %d, body %s", query, r.status, r.body)
	}
	var l priceList
	r.json(h.t, &l)
	return l
}

// process uploads a file and lets a worker complete its job with doc. It
// returns the observation id.
func (h *harness) process(token string, doc map[string]any) string {
	h.t.Helper()
	id := h.uploadOne(token, pngFile("shot.png"))
	w := h.worker()
	job := w.mustClaim()
	if job.ObservationID != id {
		h.t.Fatalf("claimed observation %s, want %s", job.ObservationID, id)
	}
	if !w.complete(job, doc) {
		h.t.Fatal("complete_job returned false")
	}
	return id
}

func TestPricesShowAProcessedScreenshotUntilTheNextReset(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	id := h.process(a.memberToken(), resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 45812, 0.95),
		ocrReading("Seville", "Pearls", 712, 95, 0, 0.9),
	))

	l := h.prices(a.memberToken(), "")

	if l.ValidUntil != "2026-11-30T14:00:00Z" {
		t.Errorf("valid_until = %s, want the next reset 2026-11-30T14:00:00Z", l.ValidUntil)
	}
	if len(l.Prices) != 2 {
		t.Fatalf("prices = %+v, want Seville Pearls and Tobacco", l.Prices)
	}
	tobacco := l.Prices[1]
	if tobacco.City != "Seville" || tobacco.Item != "Tobacco" || tobacco.Price != 412 || tobacco.PricePct != 88 ||
		tobacco.Readings != 1 || tobacco.Conflict || tobacco.CapturedAt != "2026-11-30T12:34:00Z" ||
		tobacco.CurrentStock == nil || *tobacco.CurrentStock != 45812 || tobacco.MaxStock == nil || *tobacco.MaxStock != 45812 {
		t.Errorf("Tobacco = %+v, want 412 at 88%% with stock 45812 from one reading", tobacco)
	}
	if src := tobacco.PriceSource; src == nil || src.ObservationID != id || src.ReadingID == "" {
		t.Errorf("price_source = %+v, want a reading of observation %s", src, id)
	}
	if pearls := l.Prices[0]; pearls.Item != "Pearls" || pearls.Price != 712 || *pearls.CurrentStock != 0 {
		t.Errorf("Pearls = %+v, want 712, sold out", pearls)
	}

	other := h.createAlliance("Someone Else")
	if l := h.prices(other.memberToken(), ""); len(l.Prices) != 0 {
		t.Errorf("another alliance sees prices %+v, want none", l.Prices)
	}
	if l := h.prices(a.adminToken(), "?item=Pearls"); len(l.Prices) != 1 || l.Prices[0].Item != "Pearls" {
		t.Errorf("?item=Pearls gives %+v, want only Pearls", l.Prices)
	}
}

func TestOCRReadingsVoteWeightedByConfidence(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	// 412/88 is read twice with low confidence (weight 0.4 + 0.4 = 0.8),
	// 415/88 once with high confidence (0.95): more weight beats more
	// readings. A rejected reading doesn't vote.
	h.process(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.4)))
	h.process(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 120, 0.4)))
	h.process(a.memberToken(), resultDoc(
		ocrReading("Seville", "Tobacco", 415, 88, 90, 0.95),
		rejectedReading(ocrReading("Seville", "Tobacco", 999, 88, 1, 0.99), "implausible"),
	))

	l := h.prices(a.memberToken(), "")

	if len(l.Prices) != 1 {
		t.Fatalf("prices = %+v, want one", l.Prices)
	}
	if p := l.Prices[0]; p.Price != 415 || p.PricePct != 88 || p.Readings != 3 || !p.Conflict {
		t.Errorf("price = %+v, want 415 at 88%% from 3 readings, in conflict", p)
	}
}

func TestReadingsFromAnEarlierCycleDontCount(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	h.clock.Set(time.Date(2026, 11, 30, 10, 59, 0, 0, time.UTC)) // 08:00–11:00 cycle
	old := h.process(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 400, 86, 100, 0.99)))
	h.clock.Set(time.Date(2026, 11, 30, 21, 15, 0, 0, time.UTC)) // 20:00–08:00 cycle
	h.process(a.memberToken(), resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.5)))

	l := h.prices(a.memberToken(), "")

	if l.ValidUntil != "2026-12-01T08:00:00Z" {
		t.Errorf("valid_until = %s, want 2026-12-01T08:00:00Z: the 20:00 cycle lasts until 08:00", l.ValidUntil)
	}
	if len(l.Prices) != 1 || l.Prices[0].Price != 412 || l.Prices[0].Readings != 1 {
		t.Errorf("prices = %+v, want only the current cycle's 412", l.Prices)
	}
	o := h.getObservation(a.memberToken(), old)
	if o.CurrentCycle || o.Readings[0].Status != "expired" || o.Summary.Expired != 1 {
		t.Errorf("old observation: current_cycle %v, reading status %s; want an expired reading outside the current cycle",
			o.CurrentCycle, o.Readings[0].Status)
	}
}
