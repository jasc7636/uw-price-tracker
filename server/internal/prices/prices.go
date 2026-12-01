// Package prices turns readings into one price per (city, good), at read
// time. Prices are never stored.
//
// A price cycle runs from one reset of the schedule to the next. Only the
// readings of the current cycle that aren't rejected count. The OCR readings
// vote on the (price, percentage) pair, each weighted by the lower of its
// price and percentage confidences; a tie goes to the pair captured most
// recently.
package prices

import (
	"cmp"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// Schedule is the daily price reset schedule, in UTC.
type Schedule struct {
	resets []time.Duration // since midnight, ascending
}

// ParseSchedule parses reset times such as "08:00,11:00,14:00,17:00,20:00".
func ParseSchedule(s string) (Schedule, error) {
	var resets []time.Duration
	for part := range strings.SplitSeq(s, ",") {
		t, err := time.Parse("15:04", strings.TrimSpace(part))
		if err != nil {
			return Schedule{}, fmt.Errorf("%q is not a time of day like 08:00", strings.TrimSpace(part))
		}
		d := time.Duration(t.Hour())*time.Hour + time.Duration(t.Minute())*time.Minute
		if slices.Contains(resets, d) {
			return Schedule{}, fmt.Errorf("%s appears twice", strings.TrimSpace(part))
		}
		resets = append(resets, d)
	}
	if len(resets) == 0 {
		return Schedule{}, errors.New("no reset times")
	}
	slices.Sort(resets)
	return Schedule{resets: resets}, nil
}

// Cycle returns the price cycle that t lies in: from the latest reset at or
// before t to the next reset after it.
func (s Schedule) Cycle(t time.Time) (start, end time.Time) {
	t = t.UTC()
	midnight := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
	for day := -1; day <= 1; day++ {
		for _, r := range s.resets {
			reset := midnight.AddDate(0, 0, day).Add(r)
			if !reset.After(t) {
				start = reset
			} else if end.IsZero() {
				end = reset
			}
		}
	}
	return start, end
}

// Reading is one non-rejected reading of the current cycle, with a city and
// a good.
type Reading struct {
	Ref        Ref
	City       string
	Item       string
	Price      int
	PricePct   int
	Confidence float64 // the lower of the price and percentage confidences
	CapturedAt time.Time
	Stock      *int
}

// Ref points to one reading of one observation.
type Ref struct {
	ObservationID string
	ReadingID     string
}

// Price is the consensus of the readings of one (city, good).
type Price struct {
	City               string
	Item               string
	Price              int
	PricePct           int
	CurrentStock       *int
	MaxStock           *int
	CapturedAt         time.Time // newest capture of the readings that agree with the price
	Readings           int       // all readings of the (city, good)
	Conflict           bool      // some reading disagrees with the price
	PriceSource        Ref
	CurrentStockSource *Ref
	MaxStockSource     *Ref
}

// Agrees reports whether r has the price's price and percentage.
func (p Price) Agrees(r Reading) bool {
	return r.Price == p.Price && r.PricePct == p.PricePct
}

// Key identifies a (city, good).
type Key struct{ City, Item string }

// Consensus returns one price per (city, good) of the readings, ordered by
// city and good.
func Consensus(readings []Reading) []Price {
	groups := map[Key][]Reading{}
	for _, r := range readings {
		k := Key{r.City, r.Item}
		groups[k] = append(groups[k], r)
	}
	out := make([]Price, 0, len(groups))
	for _, group := range groups {
		out = append(out, consensus(group))
	}
	slices.SortFunc(out, func(a, b Price) int {
		return cmp.Or(cmp.Compare(a.City, b.City), cmp.Compare(a.Item, b.Item))
	})
	return out
}

// pair is a (price, percentage) candidate of the vote.
type pair struct{ price, pct int }

func consensus(group []Reading) Price {
	weight := map[pair]float64{}
	newest := map[pair]time.Time{}
	for _, r := range group {
		p := pair{r.Price, r.PricePct}
		weight[p] += r.Confidence
		if r.CapturedAt.After(newest[p]) {
			newest[p] = r.CapturedAt
		}
	}
	var win pair
	first := true
	for p, w := range weight {
		if first || w > weight[win] || (w == weight[win] && newest[p].After(newest[win])) ||
			(w == weight[win] && newest[p].Equal(newest[win]) && (p.price < win.price || (p.price == win.price && p.pct < win.pct))) {
			win, first = p, false
		}
	}

	price := Price{
		City:     group[0].City,
		Item:     group[0].Item,
		Price:    win.price,
		PricePct: win.pct,
		Readings: len(group),
	}
	var source, current, highest *Reading
	for i := range group {
		r := &group[i]
		if !price.Agrees(*r) {
			price.Conflict = true
		} else {
			if r.CapturedAt.After(price.CapturedAt) {
				price.CapturedAt = r.CapturedAt
			}
			if source == nil || r.Confidence > source.Confidence ||
				(r.Confidence == source.Confidence && r.CapturedAt.After(source.CapturedAt)) {
				source = r
			}
		}
		if r.Stock != nil {
			if current == nil || r.CapturedAt.After(current.CapturedAt) {
				current = r
			}
			if highest == nil || *r.Stock > *highest.Stock ||
				(*r.Stock == *highest.Stock && r.CapturedAt.After(highest.CapturedAt)) {
				highest = r
			}
		}
	}
	price.PriceSource = source.Ref
	if current != nil {
		price.CurrentStock, price.CurrentStockSource = current.Stock, &current.Ref
	}
	if highest != nil {
		price.MaxStock, price.MaxStockSource = highest.Stock, &highest.Ref
	}
	return price
}
