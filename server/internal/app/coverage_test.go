package app_test

import (
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"uncharted-waters/server/internal/rules"
)

// cityCoverage is one city of GET /coverage.
type cityCoverage struct {
	City           string   `json:"city"`
	Prices         int      `json:"prices"`
	ItemsMissing   []string `json:"items_missing"`
	Conflicts      int      `json:"conflicts"`
	LastCapturedAt *string  `json:"last_captured_at"`
}

type coverage struct {
	ValidUntil string `json:"valid_until"`
	Summary    struct {
		CitiesTotal   int `json:"cities_total"`
		WithPrices    int `json:"with_prices"`
		WithoutPrices int `json:"without_prices"`
	} `json:"summary"`
	Cities []cityCoverage `json:"cities"`
}

func (h *harness) coverage(token string) coverage {
	h.t.Helper()
	r := h.do(request{method: "GET", path: "/coverage", bearer: token})
	if r.status != 200 {
		h.t.Fatalf("GET /coverage: status %d, body %s", r.status, r.body)
	}
	var c coverage
	r.json(h.t, &c)
	return c
}

// gameData returns the cities and the goods (sorted) of the bundled rules
// file, which the tests' server uses.
func gameData(t *testing.T) (cities, items []string) {
	t.Helper()
	r, err := rules.Load("")
	if err != nil {
		t.Fatal(err)
	}
	return r.Cities, r.ItemNames()
}

// without returns items without the ones given, keeping the order.
func without(items []string, drop ...string) []string {
	return slices.DeleteFunc(slices.Clone(items), func(s string) bool { return slices.Contains(drop, s) })
}

func TestCoverageListsEveryCityWithoutPricesFirst(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	cities, items := gameData(t)

	empty := h.coverage(token)

	if empty.ValidUntil != "2026-11-30T14:00:00Z" {
		t.Errorf("valid_until = %s, want the next reset 2026-11-30T14:00:00Z", empty.ValidUntil)
	}
	if s := empty.Summary; s.CitiesTotal != 40 || s.WithPrices != 0 || s.WithoutPrices != 40 {
		t.Errorf("summary = %+v, want 40 cities, none with prices", s)
	}
	alphabetical := slices.Sorted(slices.Values(cities))
	var got []string
	for _, c := range empty.Cities {
		got = append(got, c.City)
		if c.Prices != 0 || c.Conflicts != 0 || c.LastCapturedAt != nil || !slices.Equal(c.ItemsMissing, items) {
			t.Errorf("%s = %+v, want no prices, every good missing", c.City, c)
		}
	}
	if !slices.Equal(got, alphabetical) {
		t.Errorf("cities = %v, want all 40 by name", got)
	}

	// Seville: two prices, Tobacco in conflict; Lisbon: one price. A
	// rejected reading and another alliance's readings don't count.
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 100, 0.95),
		ocrReading("Seville", "Pearls", 712, 95, 0, 0.9),
		rejectedReading(ocrReading("Darwin", "Tobacco", 412, 88, 100, 0.9), "implausible"),
	))
	h.clock.Set(at(2 * time.Minute))
	h.process(token, resultDoc(
		ocrReading("Lisbon", "Tobacco", 400, 86, 100, 0.9),
		withStock(ocrReading("Hamburg", "Fish", 70, 100, 0, 0.9), nil),
	))
	h.clock.Set(at(3 * time.Minute))
	h.process(token, resultDoc(withStock(ocrReading("Lisbon", "Tobacco", 400, 86, 0, 0.9), nil)))
	h.clock.Set(at(5 * time.Minute))
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 415, 88, 100, 0.5)))
	other := h.createAlliance("Someone Else")
	h.process(other.memberToken(), resultDoc(ocrReading("Darwin", "Fish", 70, 100, 10, 0.9)))

	c := h.coverage(token)

	if s := c.Summary; s.CitiesTotal != 40 || s.WithPrices != 3 || s.WithoutPrices != 37 {
		t.Errorf("summary = %+v, want 40 cities, 3 with prices, 37 without", s)
	}
	got = nil
	for _, city := range c.Cities {
		got = append(got, city.City)
	}
	want := append(without(alphabetical, "Hamburg", "Lisbon", "Seville"), "Hamburg", "Lisbon", "Seville")
	if !slices.Equal(got, want) {
		t.Errorf("cities = %v, want those without prices by name, then Hamburg and Lisbon (1 price), then Seville (2)", got)
	}
	hamburg, lisbon, seville := c.Cities[37], c.Cities[38], c.Cities[39]
	// last_captured_at is the capture of the newest reading with a stock,
	// where the current stocks come from; Hamburg's only reading has none.
	wantHamburg := cityCoverage{City: "Hamburg", Prices: 1, ItemsMissing: without(items, "Fish"),
		Conflicts: 0, LastCapturedAt: nil}
	if !reflect.DeepEqual(hamburg, wantHamburg) {
		t.Errorf("Hamburg = %+v, want %+v", hamburg, wantHamburg)
	}
	// Lisbon's 12:37 reading has no stock: the 12:36 one sets it.
	wantLisbon := cityCoverage{City: "Lisbon", Prices: 1, ItemsMissing: without(items, "Tobacco"),
		Conflicts: 0, LastCapturedAt: ptr("2026-11-30T12:36:00Z")}
	if !reflect.DeepEqual(lisbon, wantLisbon) {
		t.Errorf("Lisbon = %+v, want %+v", lisbon, wantLisbon)
	}
	// Seville's 12:39 Tobacco reading lost the vote, but its stock is the
	// current one: the vote doesn't matter.
	wantSeville := cityCoverage{City: "Seville", Prices: 2, ItemsMissing: without(items, "Pearls", "Tobacco"),
		Conflicts: 1, LastCapturedAt: ptr("2026-11-30T12:39:00Z")}
	if !reflect.DeepEqual(seville, wantSeville) {
		t.Errorf("Seville = %+v, want %+v", seville, wantSeville)
	}
}

func ptr[T any](v T) *T { return &v }

func TestCoverageAgreesWithPrices(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	_, items := gameData(t)
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 100, 0.95),
		ocrReading("Seville", "Pearls", 712, 95, 0, 0.9),
		ocrReading("Lisbon", "Tobacco", 400, 86, 100, 0.9),
		ocrReading("Hamburg", "Fish", 70, 100, 10, 0.9),
	))
	h.clock.Set(at(time.Minute))
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 415, 88, 100, 0.5),
		ocrReading("Lisbon", "Tobacco", 401, 86, 100, 0.5),
		ocrReading("Hamburg", "Fish", 70, 100, 12, 0.9),
	))

	l := h.prices(token, "")
	c := h.coverage(token)

	priced := map[string][]string{}
	conflicts := map[string]int{}
	newest := map[string]string{}
	for _, p := range l.Prices {
		priced[p.City] = append(priced[p.City], p.Item)
		if p.Conflict {
			conflicts[p.City]++
		}
		if src := p.CurrentStockSource; src != nil {
			newest[p.City] = max(newest[p.City], h.getObservation(token, src.ObservationID).CapturedAt)
		}
	}
	if c.ValidUntil != l.ValidUntil {
		t.Errorf("valid_until = %s, prices say %s", c.ValidUntil, l.ValidUntil)
	}
	for _, city := range c.Cities {
		missing := without(items, priced[city.City]...)
		if city.Prices != len(priced[city.City]) || !slices.Equal(city.ItemsMissing, missing) ||
			city.Conflicts != conflicts[city.City] || optional(city.LastCapturedAt) != newest[city.City] {
			t.Errorf("%s = %d prices, %d missing, %d conflicts, last captured %v; GET /prices has %d prices, %d missing, %d conflicts, newest current stock captured %q",
				city.City, city.Prices, len(city.ItemsMissing), city.Conflicts, optional(city.LastCapturedAt),
				len(priced[city.City]), len(missing), conflicts[city.City], newest[city.City])
		}
	}
	if c.Summary.WithPrices != len(priced) {
		t.Errorf("with_prices = %d, GET /prices has %d cities", c.Summary.WithPrices, len(priced))
	}
}

// optional is *s, or empty when s is nil.
func optional(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func TestCoverageIsEmptyAgainAfterTheReset(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 412, 88, 100, 0.95)))
	if s := h.coverage(token).Summary; s.WithPrices != 1 {
		t.Fatalf("before the reset: summary %+v, want Seville with a price", s)
	}

	h.clock.Set(time.Date(2026, 11, 30, 14, 0, 0, 0, time.UTC))
	c := h.coverage(token)

	if c.ValidUntil != "2026-11-30T17:00:00Z" {
		t.Errorf("valid_until = %s, want the next reset 2026-11-30T17:00:00Z", c.ValidUntil)
	}
	if s := c.Summary; s.CitiesTotal != 40 || s.WithPrices != 0 || s.WithoutPrices != 40 {
		t.Errorf("after the reset: summary %+v, want no city with prices", s)
	}
	for _, city := range c.Cities {
		if city.City == "Seville" && (city.Prices != 0 || city.LastCapturedAt != nil) {
			t.Errorf("after the reset: Seville = %+v, want no prices", city)
		}
	}
}

func TestCoverageAsCSV(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	cities, items := gameData(t)
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 412, 88, 100, 0.95),
		ocrReading("Seville", "Pearls", 712, 95, 0, 0.9),
	))
	h.clock.Set(at(time.Minute))
	h.process(token, resultDoc(ocrReading("Seville", "Tobacco", 415, 88, 100, 0.5)))

	want := [][]string{{"city", "prices", "items_missing", "conflicts", "last_captured_at"}}
	for _, city := range slices.Sorted(slices.Values(without(cities, "Seville"))) {
		want = append(want, []string{city, "0", strings.Join(items, ";"), "0", ""})
	}
	want = append(want, []string{"Seville", "2", strings.Join(without(items, "Pearls", "Tobacco"), ";"), "1",
		"2026-11-30T12:35:00Z"})
	for _, req := range []request{
		{method: "GET", path: "/coverage?format=csv", bearer: token},
		{method: "GET", path: "/coverage", bearer: a.adminToken(), header: http.Header{"Accept": {"text/csv"}}},
	} {
		if got := csvRows(t, h.do(req)); !reflect.DeepEqual(got, want) {
			t.Errorf("%s %v: CSV =\n%v\nwant\n%v", req.path, req.header, got, want)
		}
	}

	wantProblem(t, h.do(request{method: "GET", path: "/coverage?format=xml", bearer: token}), http.StatusBadRequest)
}
