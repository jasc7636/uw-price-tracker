package app_test

import (
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"
)

// trade is one sale or purchase of GET /routes.
type trade struct {
	Item     string `json:"item"`
	Quantity int    `json:"quantity"`
	Price    int    `json:"price"`
	Amount   int    `json:"amount"`
}

type routeStop struct {
	City string  `json:"city"`
	Sell []trade `json:"sell"`
	Buy  []trade `json:"buy"`
}

type route struct {
	Rank            int         `json:"rank"`
	NetGain         int         `json:"net_gain"`
	GainPerCapacity float64     `json:"gain_per_capacity"`
	Stops           []routeStop `json:"stops"`
	Warnings        []string    `json:"warnings"`
}

type routeList struct {
	ValidUntil   string  `json:"valid_until"`
	SearchedLegs int     `json:"searched_legs"`
	Routes       []route `json:"routes"`
}

func (h *harness) routes(token, query string) routeList {
	h.t.Helper()
	r := h.do(request{method: "GET", path: "/routes?" + query, bearer: token})
	if r.status != 200 {
		h.t.Fatalf("GET /routes?%s: status %d, body %s", query, r.status, r.body)
	}
	var l routeList
	r.json(h.t, &l)
	return l
}

// stop is a route stop; nil trades are empty.
func stop(city string, sell, buy []trade) routeStop {
	if sell == nil {
		sell = []trade{}
	}
	if buy == nil {
		buy = []trade{}
	}
	return routeStop{City: city, Sell: sell, Buy: buy}
}

func tr(item string, quantity, price int) trade {
	return trade{Item: item, Quantity: quantity, Price: price, Amount: quantity * price}
}

// wantRoutes compares the routes' stops and gains, in rank order.
func wantRoutes(t *testing.T, got []route, want ...route) {
	t.Helper()
	if want == nil {
		want = []route{}
	}
	for i := range want {
		want[i].Rank = i + 1
		if want[i].Warnings == nil {
			want[i].Warnings = []string{}
		}
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("routes =\n%+v\nwant\n%+v", got, want)
	}
}

func TestTheMostProfitableRouteRanksFirst(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Tobacco weighs 50, Fish 5: per unit of capacity Tobacco gains 2 from
	// Seville to Lisbon, Fish only 1.
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 400, 88, 1000, 0.95),
		ocrReading("Seville", "Fish", 70, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 75, 100, 1000, 0.95),
		ocrReading("Hamburg", "Tobacco", 460, 95, 1000, 0.95),
	))

	l := h.routes(token, "capacity=1000")

	if l.ValidUntil != "2026-11-30T14:00:00Z" {
		t.Errorf("valid_until = %s, want the next reset 2026-11-30T14:00:00Z", l.ValidUntil)
	}
	wantRoutes(t, l.Routes,
		route{NetGain: 2000, GainPerCapacity: 2, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, nil),
		}},
		route{NetGain: 1200, GainPerCapacity: 1.2, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
			stop("Hamburg", []trade{tr("Tobacco", 20, 460)}, nil),
		}},
		route{NetGain: 800, GainPerCapacity: 0.8, Stops: []routeStop{
			stop("Hamburg", nil, []trade{tr("Tobacco", 20, 460)}),
			stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, nil),
		}},
	)
}

func TestRoutesSailSeveralLegsFromTheStartCity(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Tobacco (weight 50) gains 100 from Seville to Lisbon; Fish (weight 5)
	// gains 20 on the way back.
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 400, 88, 1000, 0.95),
		ocrReading("Seville", "Fish", 80, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 60, 100, 1000, 0.95),
	))
	there := []routeStop{
		stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
		stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, nil),
	}
	andBack := []routeStop{
		stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
		stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, []trade{tr("Fish", 200, 60)}),
		stop("Seville", []trade{tr("Fish", 200, 80)}, nil),
	}

	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&legs=2").Routes,
		route{NetGain: 6000, GainPerCapacity: 6, Stops: andBack},
		route{NetGain: 2000, GainPerCapacity: 2, Stops: there},
	)
	wantRoutes(t, h.routes(token, "capacity=1000&from=Lisbon").Routes,
		route{NetGain: 4000, GainPerCapacity: 4, Stops: []routeStop{
			stop("Lisbon", nil, []trade{tr("Fish", 200, 60)}),
			stop("Seville", []trade{tr("Fish", 200, 80)}, nil),
		}},
	)
	// Without prices in Hamburg, the ship sails empty to the first purchase.
	wantRoutes(t, h.routes(token, "capacity=1000&from=Hamburg&legs=2").Routes,
		route{NetGain: 4000, GainPerCapacity: 4, Stops: []routeStop{
			stop("Hamburg", nil, nil),
			stop("Lisbon", nil, []trade{tr("Fish", 200, 60)}),
			stop("Seville", []trade{tr("Fish", 200, 80)}, nil),
		}},
		route{NetGain: 2000, GainPerCapacity: 2, Stops: []routeStop{
			stop("Hamburg", nil, nil),
			stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, nil),
		}},
	)
	wantRoutes(t, h.routes(token, "capacity=1000&from=Hamburg").Routes)
	// The best first: limit cuts the rest.
	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&legs=2&limit=1").Routes,
		route{NetGain: 6000, GainPerCapacity: 6, Stops: andBack},
	)
}

func TestARouteThatEndsSellsTheGoodsOnBoardAtItsBest(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Gold and Tea Leaves on board sell far better in Hamburg than in Lisbon,
	// so routes going on from Lisbon keep them; one ending there sells both.
	// Neither city sells them.
	h.process(token, resultDoc(
		ocrReading("Seville", "Fish", 70, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 80, 100, 1000, 0.95),
		sellTabReading("Lisbon", "Gold", 900, 100),
		sellTabReading("Lisbon", "Tea Leaves", 300, 100),
		sellTabReading("Hamburg", "Gold", 2000, 100),
		sellTabReading("Hamburg", "Tea Leaves", 1000, 100),
	))

	// Gold weighs 75 and Tea Leaves 37: 888 are left for 177 Fish.
	got := routeThrough(t, h.routes(token, "capacity=1000&from=Seville&legs=2&limit=50&items=Gold:1&items=Tea%20Leaves:1").Routes,
		"Seville", "Lisbon")
	wantStops := []routeStop{
		stop("Seville", nil, []trade{tr("Fish", 177, 70)}),
		stop("Lisbon", []trade{tr("Fish", 177, 80), tr("Gold", 1, 900), tr("Tea Leaves", 1, 300)}, nil),
	}
	if got.NetGain != 2970 || !reflect.DeepEqual(got.Stops, wantStops) {
		t.Errorf("route = %+v, want a net gain of 2970 and stops %+v", got, wantStops)
	}
}

func TestCurrentStockRoutesStopGrowingAfterOneAndAHalfSeconds(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 400, 88, 1000, 0.95),
		ocrReading("Seville", "Fish", 80, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 60, 100, 1000, 0.95),
	))
	there := route{NetGain: 2000, GainPerCapacity: 2, Stops: []routeStop{
		stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
		stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, nil),
	}}
	andBack := route{NetGain: 6000, GainPerCapacity: 6, Stops: []routeStop{
		stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
		stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, []trade{tr("Fish", 200, 60)}),
		stop("Seville", []trade{tr("Fish", 200, 80)}, nil),
	}}

	searched := func(l routeList, want int) {
		t.Helper()
		if l.SearchedLegs != want {
			t.Errorf("searched_legs = %d, want %d", l.SearchedLegs, want)
		}
	}

	// The search reads the clock at its start and before each further sailing.
	// When a sailing takes a second, it goes on after the first one and stops
	// after the second.
	h.clock.AdvanceOnEveryRead(time.Second)
	wentOn := h.routes(token, "capacity=1000&from=Seville&legs=3")
	wantRoutes(t, wentOn.Routes, andBack, there)
	searched(wentOn, 2)
	// When the first one takes 1.5 seconds, the answer has the routes found
	// so far.
	h.clock.AdvanceOnEveryRead(1500 * time.Millisecond)
	cut := h.routes(token, "capacity=1000&from=Seville&legs=2")
	wantRoutes(t, cut.Routes, there)
	searched(cut, 1)
	// The exact search of the other modes has no time limit.
	restocked := h.routes(token, "capacity=1000&from=Seville&legs=2&stock=restock")
	wantRoutes(t, restocked.Routes, andBack, there)
	searched(restocked, 2)
	h.clock.AdvanceOnEveryRead(0)
	full := h.routes(token, "capacity=1000&from=Seville&legs=2")
	wantRoutes(t, full.Routes, andBack, there)
	searched(full, 2)
	// Sailings without a route to them were searched all the same.
	searched(h.routes(token, "capacity=1000&from=Seville&legs=10"), 10)
}

func TestPurchasesAreLimitedByTheCurrentStockUnlessStockIsIgnored(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 400, 88, 12, 0.95),
		ocrReading("Seville", "Fish", 70, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 75, 100, 1000, 0.95),
		ocrReading("Hamburg", "Tobacco", 450, 95, 0, 0.95), // sold out
	))

	// 12 Tobacco take 600 of the 1000; Fish fills the rest.
	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville").Routes,
		route{NetGain: 1600, GainPerCapacity: 1.6, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 12, 400), tr("Fish", 80, 70)}),
			stop("Lisbon", []trade{tr("Tobacco", 12, 500), tr("Fish", 80, 75)}, nil),
		}},
		route{NetGain: 600, GainPerCapacity: 0.6, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 12, 400)}),
			stop("Hamburg", []trade{tr("Tobacco", 12, 450)}, nil),
		}},
	)
	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&stock=ignore").Routes,
		route{NetGain: 2000, GainPerCapacity: 2, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, nil),
		}},
		route{NetGain: 1000, GainPerCapacity: 1, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
			stop("Hamburg", []trade{tr("Tobacco", 20, 450)}, nil),
		}},
	)
	// Nothing to buy in a sold-out Hamburg, unless stock is ignored. The
	// old use_stock is ignored like any unknown parameter.
	wantRoutes(t, h.routes(token, "capacity=1000&from=Hamburg").Routes)
	wantRoutes(t, h.routes(token, "capacity=1000&from=Hamburg&use_stock=false").Routes)
	wantRoutes(t, h.routes(token, "capacity=1000&from=Hamburg&stock=ignore").Routes,
		route{NetGain: 1000, GainPerCapacity: 1, Stops: []routeStop{
			stop("Hamburg", nil, []trade{tr("Tobacco", 20, 450)}),
			stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, nil),
		}},
	)
}

func TestPurchasesComeInTheOrderTheHoldWasFilled(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Gold gains the most per unit, but little for its weight. Dye, Peanuts
	// and Tin gain the same per weight, and Tin the most per unit of them.
	h.process(token, resultDoc(
		ocrReading("Seville", "Gold", 900, 100, 1000, 0.95),
		ocrReading("Seville", "Tin", 350, 100, 8, 0.95),
		ocrReading("Seville", "Peanuts", 110, 100, 20, 0.95),
		ocrReading("Seville", "Meat", 90, 100, 1000, 0.95),
		ocrReading("Seville", "Dye", 300, 100, 10, 0.95),
		ocrReading("Seville", "Fish", 70, 100, 40, 0.95),
		ocrReading("Lisbon", "Gold", 1000, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tin", 400, 100, 1000, 0.95),
		ocrReading("Lisbon", "Peanuts", 130, 100, 1000, 0.95),
		ocrReading("Lisbon", "Meat", 96, 100, 1000, 0.95),
		ocrReading("Lisbon", "Dye", 340, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 85, 100, 1000, 0.95),
	))

	got := routeThrough(t, h.routes(token, "capacity=1000&from=Seville").Routes, "Seville", "Lisbon").Stops[0].Buy
	want := []trade{ // gain / weight; what limits it, and the hold left after it
		tr("Fish", 40, 70),     // 15 / 5 = 3; stock, 800
		tr("Dye", 10, 300),     // 40 / 20 = 2; stock, 600
		tr("Peanuts", 20, 110), // 20 / 10 = 2; stock, 400
		tr("Tin", 8, 350),      // 50 / 25 = 2; stock, 200
		tr("Gold", 2, 900),     // 100 / 75 = 1.33; hold, 50
		tr("Meat", 8, 90),      // 6 / 6 = 1; hold, 2
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("purchases =\n%+v\nwant\n%+v", got, want)
	}
}

func TestRestockedPurchasesAreLimitedByTheMaxStockAtEveryVisit(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Seville had 16 Tobacco this cycle, 12 when last seen; Hamburg had 10
	// and is sold out now. Hamburg's Fish was never in stock: its max stock
	// is 0.
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 400, 88, 16, 0.95),
		ocrReading("Hamburg", "Tobacco", 450, 95, 10, 0.95),
	))
	h.clock.Set(at(2 * time.Minute))
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 400, 88, 12, 0.95),
		ocrReading("Seville", "Fish", 80, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 60, 100, 1000, 0.95),
		ocrReading("Hamburg", "Tobacco", 450, 95, 0, 0.95),
		ocrReading("Hamburg", "Fish", 50, 100, 0, 0.95),
	))

	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville").Routes,
		route{NetGain: 1200, GainPerCapacity: 1.2, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 12, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 12, 500)}, nil),
		}},
		route{NetGain: 600, GainPerCapacity: 0.6, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 12, 400)}),
			stop("Hamburg", []trade{tr("Tobacco", 12, 450)}, nil),
		}},
	)
	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&stock=restock").Routes,
		route{NetGain: 1600, GainPerCapacity: 1.6, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 16, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 16, 500)}, nil),
		}},
		route{NetGain: 800, GainPerCapacity: 0.8, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 16, 400)}),
			stop("Hamburg", []trade{tr("Tobacco", 16, 450)}, nil),
		}},
	)
	// Back in Seville, the route buys 16 Tobacco again.
	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&legs=3&limit=1&stock=restock").Routes,
		route{NetGain: 7200, GainPerCapacity: 7.2, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 16, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 16, 500)}, []trade{tr("Fish", 200, 60)}),
			stop("Seville", []trade{tr("Fish", 200, 80)}, []trade{tr("Tobacco", 16, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 16, 500)}, nil),
		}},
	)
	// Sold out now, Hamburg's Tobacco is bought up to its max stock; its
	// Fish, never in stock, isn't bought.
	wantRoutes(t, h.routes(token, "capacity=1000&from=Hamburg").Routes)
	wantRoutes(t, h.routes(token, "capacity=1000&from=Hamburg&stock=restock").Routes,
		route{NetGain: 500, GainPerCapacity: 0.5, Stops: []routeStop{
			stop("Hamburg", nil, []trade{tr("Tobacco", 10, 450)}),
			stop("Lisbon", []trade{tr("Tobacco", 10, 500)}, nil),
		}},
	)
}

func TestARouteBackToACityBuysOnlyWhatIsLeftOfItsStock(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Seville has 30 Tobacco: the first visit buys the 20 that fit.
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 400, 88, 30, 0.95),
		ocrReading("Seville", "Fish", 80, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 60, 100, 1000, 0.95),
	))

	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&legs=3&limit=1").Routes,
		route{NetGain: 7000, GainPerCapacity: 7, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, []trade{tr("Fish", 200, 60)}),
			stop("Seville", []trade{tr("Fish", 200, 80)}, []trade{tr("Tobacco", 10, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 10, 500)}, nil),
		}},
	)
}

func TestAGoodBoughtOutOnTheFirstVisitIsNotBoughtAgain(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 400, 88, 12, 0.95),
		ocrReading("Seville", "Fish", 80, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 60, 100, 1000, 0.95),
	))

	// Back in Seville there is no Tobacco left to take to Lisbon, so no
	// route sails there a second time.
	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&legs=3").Routes,
		route{NetGain: 5200, GainPerCapacity: 5.2, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 12, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 12, 500)}, []trade{tr("Fish", 200, 60)}),
			stop("Seville", []trade{tr("Fish", 200, 80)}, nil),
		}},
		route{NetGain: 1200, GainPerCapacity: 1.2, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 12, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 12, 500)}, nil),
		}},
	)
}

// routeThrough returns the route through the given cities.
func routeThrough(t *testing.T, routes []route, cities ...string) route {
	t.Helper()
	for _, r := range routes {
		var through []string
		for _, s := range r.Stops {
			through = append(through, s.City)
		}
		if reflect.DeepEqual(through, cities) {
			return r
		}
	}
	t.Fatalf("no route through %v", cities)
	return route{}
}

func TestSellingIntoACityAddsNothingToWhatCanBeBoughtThere(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Seville has 30 Tobacco. Tobacco is cheaper in Hamburg, dearer in Lisbon.
	h.process(token, resultDoc(
		ocrReading("Hamburg", "Tobacco", 300, 66, 1000, 0.95),
		ocrReading("Seville", "Tobacco", 400, 88, 30, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 60, 100, 1000, 0.95),
		ocrReading("Hamburg", "Fish", 80, 100, 1000, 0.95),
	))

	// The 20 Tobacco sold into Seville don't count: of its 30, 10 are left.
	got := routeThrough(t, h.routes(token, "capacity=1000&from=Seville&legs=4&limit=50").Routes,
		"Seville", "Lisbon", "Hamburg", "Seville", "Lisbon")
	wantStops := []routeStop{
		stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
		stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, []trade{tr("Fish", 200, 60)}),
		stop("Hamburg", []trade{tr("Fish", 200, 80)}, []trade{tr("Tobacco", 20, 300)}),
		stop("Seville", []trade{tr("Tobacco", 20, 400)}, []trade{tr("Tobacco", 10, 400)}),
		stop("Lisbon", []trade{tr("Tobacco", 10, 500)}, nil),
	}
	if got.NetGain != 9000 || !reflect.DeepEqual(got.Stops, wantStops) {
		t.Errorf("route = %+v, want a net gain of 9000 and stops %+v", got, wantStops)
	}
}

func TestSubtractingWhatARouteBoughtCanChangeTheBestRoute(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Seville has 30 Tobacco; the first visit buys 20 of them.
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 400, 88, 30, 0.95),
		ocrReading("Seville", "Fish", 80, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 60, 100, 1000, 0.95),
		ocrReading("Hamburg", "Tobacco", 380, 84, 1000, 0.95),
		ocrReading("Hamburg", "Fish", 75, 100, 1000, 0.95),
	))
	backAndForth := func(tobacco int) []routeStop {
		return []routeStop{
			stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, []trade{tr("Fish", 200, 60)}),
			stop("Seville", []trade{tr("Fish", 200, 80)}, []trade{tr("Tobacco", tobacco, 400)}),
			stop("Lisbon", []trade{tr("Tobacco", tobacco, 500)}, nil),
		}
	}
	viaHamburg := []routeStop{
		stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
		stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, []trade{tr("Fish", 200, 60)}),
		stop("Hamburg", []trade{tr("Fish", 200, 75)}, []trade{tr("Tobacco", 20, 380)}),
		stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, nil),
	}

	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&legs=3&limit=2&stock=restock").Routes,
		route{NetGain: 8000, GainPerCapacity: 8, Stops: backAndForth(20)},
		route{NetGain: 7400, GainPerCapacity: 7.4, Stops: viaHamburg},
	)
	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&legs=3&limit=2").Routes,
		route{NetGain: 7400, GainPerCapacity: 7.4, Stops: viaHamburg},
		route{NetGain: 7000, GainPerCapacity: 7, Stops: backAndForth(10)},
	)
}

// sellTabReading is a reading of the Sell tab: a price without a stock,
// since a city buys every good but may not sell it.
func sellTabReading(city, item string, price, pct int) map[string]any {
	r := withStock(ocrReading(city, item, price, pct, 0, 0.95), nil)
	r["screen"] = "sell"
	return r
}

func TestGoodsAreBoughtOnlyWhereTheirStockIsKnown(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Seville's Tobacco was read on the Sell tab only: Seville may not sell
	// it at all. Lisbon's Sell tab price can still be sold into.
	h.process(token, resultDoc(
		sellTabReading("Seville", "Tobacco", 400, 88),
		ocrReading("Seville", "Fish", 70, 100, 1000, 0.95),
		sellTabReading("Lisbon", "Tobacco", 500, 100),
		sellTabReading("Lisbon", "Fish", 75, 100),
	))
	fish := route{NetGain: 1000, GainPerCapacity: 1, Stops: []routeStop{
		stop("Seville", nil, []trade{tr("Fish", 200, 70)}),
		stop("Lisbon", []trade{tr("Fish", 200, 75)}, nil),
	}}

	wantRoutes(t, h.routes(token, "capacity=1000").Routes, fish)
	wantRoutes(t, h.routes(token, "capacity=1000&stock=ignore").Routes, fish)
	wantRoutes(t, h.routes(token, "capacity=1000&stock=restock").Routes, fish)
	// Goods on board sell into a Sell tab price as before.
	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&items=Tobacco:10").Routes,
		route{NetGain: 5500, GainPerCapacity: 5.5, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Fish", 100, 70)}),
			stop("Lisbon", []trade{tr("Fish", 100, 75), tr("Tobacco", 10, 500)}, nil),
		}},
	)
}

func TestGoodsOnBoardCanBeSoldAtAnyStop(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Per unit of weight, Fish gains 2 from Seville to Lisbon, Meat 2 on the
	// way back. Tobacco sells best in Hamburg; Lisbon has none to sell.
	h.process(token, resultDoc(
		ocrReading("Seville", "Fish", 70, 100, 1000, 0.95),
		ocrReading("Seville", "Meat", 102, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 80, 100, 1000, 0.95),
		ocrReading("Lisbon", "Meat", 90, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 0, 0.95),
		ocrReading("Hamburg", "Tobacco", 620, 100, 1000, 0.95),
	))
	// 10 Tobacco weigh 500 of the 1000. Their sale counts in full.
	tobacco := "&items=Tobacco:10"

	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&legs=2"+tobacco).Routes,
		// Selling the Tobacco in Lisbon frees the hold for Meat.
		route{NetGain: 7992, GainPerCapacity: 7.99, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Fish", 100, 70)}),
			stop("Lisbon", []trade{tr("Fish", 100, 80), tr("Tobacco", 10, 500)}, []trade{tr("Meat", 166, 90)}),
			stop("Seville", []trade{tr("Meat", 166, 102)}, nil),
		}},
		route{NetGain: 7200, GainPerCapacity: 7.2, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Fish", 100, 70)}),
			stop("Lisbon", []trade{tr("Fish", 100, 80)}, nil),
			stop("Hamburg", []trade{tr("Tobacco", 10, 620)}, nil),
		}},
		route{NetGain: 6200, GainPerCapacity: 6.2, Stops: []routeStop{
			stop("Seville", nil, nil),
			stop("Hamburg", []trade{tr("Tobacco", 10, 620)}, nil),
		}},
		// Each sequence of cities once, at its best: not also with the
		// Tobacco kept on board, which would count 0.
		route{NetGain: 6000, GainPerCapacity: 6, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Fish", 100, 70)}),
			stop("Lisbon", []trade{tr("Fish", 100, 80), tr("Tobacco", 10, 500)}, nil),
		}},
	)
	// Sold at the start, the Tobacco makes room for Meat.
	wantRoutes(t, h.routes(token, "capacity=1000&from=Lisbon"+tobacco).Routes,
		route{NetGain: 6992, GainPerCapacity: 6.99, Stops: []routeStop{
			stop("Lisbon", []trade{tr("Tobacco", 10, 500)}, []trade{tr("Meat", 166, 90)}),
			stop("Seville", []trade{tr("Meat", 166, 102)}, nil),
		}},
		route{NetGain: 6200, GainPerCapacity: 6.2, Stops: []routeStop{
			stop("Lisbon", nil, nil),
			stop("Hamburg", []trade{tr("Tobacco", 10, 620)}, nil),
		}},
	)
	// Agate sells nowhere: it stays on board, taking 500, and counts 0.
	wantRoutes(t, h.routes(token, "capacity=1000&from=Seville&items=Agate:2&items=Agate:3").Routes,
		route{NetGain: 1000, GainPerCapacity: 1, Stops: []routeStop{
			stop("Seville", nil, []trade{tr("Fish", 100, 70)}),
			stop("Lisbon", []trade{tr("Fish", 100, 80)}, nil),
		}},
	)
}

func TestRoutesWarnAboutConflictsAndUnknownWeights(t *testing.T) {
	h := newHarness(t, "RULES_FILE", unknownPorcelainRules(t))
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	h.process(token, resultDoc(
		ocrReading("Seville", "Tobacco", 400, 88, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 500, 100, 1000, 0.95),
		ocrReading("Lisbon", "Tobacco", 505, 101, 1000, 0.5), // loses the vote
		// Porcelain's weight is unknown in this rules file: it would gain from Seville to
		// Lisbon, but never from Hamburg to Seville, where Hamburg may not sell it.
		ocrReading("Seville", "Porcelain", 300, 100, 1000, 0.95),
		ocrReading("Lisbon", "Porcelain", 400, 100, 1000, 0.95),
		sellTabReading("Hamburg", "Porcelain", 250, 100),
		ocrReading("Hamburg", "Fish", 70, 100, 1000, 0.95),
		ocrReading("Seville", "Fish", 79, 100, 1000, 0.95),
	))
	toLisbon := []routeStop{
		stop("Seville", nil, []trade{tr("Tobacco", 20, 400)}),
		stop("Lisbon", []trade{tr("Tobacco", 20, 500)}, nil),
	}
	toSeville := []routeStop{
		stop("Hamburg", nil, []trade{tr("Fish", 200, 70)}),
		stop("Seville", []trade{tr("Fish", 200, 79)}, nil),
	}
	const (
		conflict  = "Price for Tobacco in Lisbon has conflicting readings"
		porcelain = "Weight of Porcelain unknown, left out of routes"
	)

	for _, query := range []string{"capacity=1000", "capacity=1000&stock=ignore", "capacity=1000&stock=restock"} {
		wantRoutes(t, h.routes(token, query).Routes,
			route{NetGain: 2000, GainPerCapacity: 2, Stops: toLisbon, Warnings: []string{conflict, porcelain}},
			route{NetGain: 1800, GainPerCapacity: 1.8, Stops: toSeville},
		)
	}
	// Porcelain on board is left out too: it takes no capacity and isn't
	// sold, however much there is.
	wantRoutes(t, h.routes(token, "capacity=1000&items=Porcelain:5000").Routes,
		route{NetGain: 2000, GainPerCapacity: 2, Stops: toLisbon, Warnings: []string{conflict, porcelain}},
		route{NetGain: 1800, GainPerCapacity: 1.8, Stops: toSeville, Warnings: []string{porcelain}},
	)
}

func TestTheUnknownWeightWarningFollowsTheStockMode(t *testing.T) {
	h := newHarness(t, "RULES_FILE", unknownPorcelainRules(t))
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	// Seville had 50 Porcelain this cycle and is sold out now.
	h.process(token, resultDoc(ocrReading("Seville", "Porcelain", 300, 100, 50, 0.95)))
	h.clock.Set(at(2 * time.Minute))
	h.process(token, resultDoc(
		ocrReading("Seville", "Porcelain", 300, 100, 0, 0.95),
		ocrReading("Lisbon", "Porcelain", 400, 100, 1000, 0.95),
		ocrReading("Seville", "Fish", 70, 100, 1000, 0.95),
		ocrReading("Lisbon", "Fish", 75, 100, 1000, 0.95),
	))
	fish := []routeStop{
		stop("Seville", nil, []trade{tr("Fish", 200, 70)}),
		stop("Lisbon", []trade{tr("Fish", 200, 75)}, nil),
	}
	porcelain := []string{"Weight of Porcelain unknown, left out of routes"}

	wantRoutes(t, h.routes(token, "capacity=1000").Routes, route{NetGain: 1000, GainPerCapacity: 1, Stops: fish})
	for _, mode := range []string{"ignore", "restock"} {
		wantRoutes(t, h.routes(token, "capacity=1000&stock="+mode).Routes,
			route{NetGain: 1000, GainPerCapacity: 1, Stops: fish, Warnings: porcelain})
	}
}

func TestCargoOnBoardHeavierThanTheCapacityIs422(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	light := []string{"Bananas", "Fish", "Meat", "Peanuts", "Medicine", "Paper", "Leather", "Dye", "Cloth"}
	var readings []map[string]any
	for _, item := range light {
		readings = append(readings, ocrReading("Seville", item, 100, 100, 1000, 0.95))
	}
	h.process(token, resultDoc(readings...))
	get := func(query string) response {
		return h.do(request{method: "GET", path: "/routes?" + query, bearer: token})
	}

	// Tobacco weighs 50, Fish 5.
	for _, query := range []string{
		"capacity=1000&items=Tobacco:21",
		"capacity=1000&items=Tobacco:10&items=Fish:101",
		"capacity=1000&items=Tobacco:10&items=Tobacco:11",
		"capacity=1000&items=Tobacco:99999999999999999999999",
	} {
		wantProblem(t, get(query), http.StatusUnprocessableEntity)
	}
	for _, query := range []string{
		"capacity=1000&items=Tobacco:20",
		"capacity=1000&items=Tobacco:10&items=Fish:100",
		"capacity=1000&items=Tobacco:0",
	} {
		if r := get(query); r.status != 200 {
			t.Errorf("%s: status %d, want 200; body %s", query, r.status, r.body)
		}
	}

	// Each good on board that sells somewhere doubles the work: at most 8.
	nine := "capacity=1000"
	for _, item := range light {
		nine += "&items=" + item + ":1"
	}
	wantProblem(t, get(nine), http.StatusUnprocessableEntity)
	if r := get(strings.TrimSuffix(nine, "&items=Cloth:1")); r.status != 200 {
		t.Errorf("8 goods on board: status %d, want 200; body %s", r.status, r.body)
	}
}

func TestRoutesRejectInvalidParameters(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	for _, query := range []string{
		"",
		"capacity=0",
		"capacity=lots",
		"capacity=1000&legs=0",
		"capacity=1000&legs=11",
		"capacity=1000&limit=0",
		"capacity=1000&limit=51",
		"capacity=1000&from=Atlantis",
		"capacity=1000&items=Tobacco",
		"capacity=1000&items=Tobacco:",
		"capacity=1000&items=Tobacco:-1",
		"capacity=1000&items=Tobacco:%2B1",
		"capacity=1000&items=Unobtainium:3",
		"capacity=1000&stock=maybe",
		"capacity=1000&stock=Current",
		"capacity=1000&stock=",
	} {
		wantProblem(t, h.do(request{method: "GET", path: "/routes?" + query, bearer: a.memberToken()}), http.StatusBadRequest)
	}
	// At most 10 legs.
	if r := h.do(request{method: "GET", path: "/routes?capacity=1000&legs=10", bearer: a.memberToken()}); r.status != 200 {
		t.Errorf("10 legs: status %d, want 200; body %s", r.status, r.body)
	}
	// Admins may ask too.
	if r := h.do(request{method: "GET", path: "/routes?capacity=1000&legs=5&limit=50", bearer: a.adminToken()}); r.status != 200 {
		t.Errorf("admin: status %d, want 200; body %s", r.status, r.body)
	}
}

func TestRoutesAreQuickForTenLegsOverEveryCityAndGood(t *testing.T) {
	h := newHarness(t)
	a := h.createAlliance("Northern Traders")
	token := a.memberToken()
	cities, items := gameData(t)
	// Every city prices every good between 85 and 110 % of 400, some
	// without a stock, some with a conflict.
	var readings []map[string]any
	for c, city := range cities {
		for i, item := range items {
			pct := 85 + (c*7+i*13+c*i)%26
			r := ocrReading(city, item, 4*pct, pct, 50+(c*31+i*17)%400, 0.95)
			if (c+i)%5 == 0 {
				r = withStock(r, nil)
			}
			readings = append(readings, r)
			if (c*i)%11 == 3 {
				readings = append(readings, ocrReading(city, item, 4*pct+1, pct, 10, 0.5))
			}
		}
	}
	h.process(token, resultDoc(readings...))

	for _, base := range []string{
		"capacity=1200&legs=10&limit=50",
		"capacity=5000&legs=10&limit=50&items=Tobacco:20&items=Fish:30&items=Gold:5&items=Tea%20Leaves:4",
		"capacity=5000&legs=10&limit=50&from=Seville&items=Bananas:1&items=Fish:1&items=Meat:1&items=Peanuts:1" +
			"&items=Medicine:1&items=Paper:1&items=Leather:1&items=Dye:1",
	} {
		for _, mode := range []string{"ignore", "current", "restock"} {
			query := base + "&stock=" + mode
			start := time.Now()
			l := h.routes(token, query)
			took := time.Since(start)
			t.Logf("%s: %d routes in %v", query, len(l.Routes), took)
			if took > time.Second {
				t.Errorf("%s took %v, want under 1s", query, took)
			}
			if len(l.Routes) != 50 {
				t.Errorf("%s: %d routes, want 50", query, len(l.Routes))
			}
			for i, r := range l.Routes {
				if i > 0 && r.NetGain > l.Routes[i-1].NetGain {
					t.Errorf("%s: route %d gains %d, more than route %d", query, r.Rank, r.NetGain, i)
				}
				if len(r.Stops) < 2 || len(r.Stops) > 11 {
					t.Errorf("%s: route %d has %d stops", query, r.Rank, len(r.Stops))
				}
			}
		}
	}
}
