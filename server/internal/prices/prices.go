// Package prices turns readings into one price per (city, good), at read
// time. Prices are never stored.
//
// A price cycle runs from one reset of the schedule to the next. Only the
// readings of the current cycle that aren't rejected count. Corrections come
// first: the most recently edited admin-edited reading, else the most
// recently edited uploader-edited one. Without corrections the OCR readings
// vote on the (price, percentage) pair, each weighted by the lower of its
// price and percentage confidences; a tie goes to the pair captured most
// recently. Stock always comes from the newest captured reading with a
// stock, edited or not.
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
	// EditedBy is the editor of a corrected reading ("admin" or
	// "uploader"), with the time of the edit; nil for OCR readings.
	EditedBy *string
	EditedAt time.Time
}

// Editors, as stored with an edited reading.
const (
	EditorAdmin    = "admin"
	EditorUploader = "uploader"
)

// Ref points to one reading of one observation.
type Ref struct {
	ObservationID string
	ReadingID     string
}

// Price is the consensus of the readings of one (city, good).
type Price struct {
	City         string
	Item         string
	Price        int
	PricePct     int
	CurrentStock *int
	// CurrentStockCapturedAt is the capture time of the reading that sets
	// CurrentStock, nil without a stock.
	CurrentStockCapturedAt *time.Time
	MaxStock               *int
	CapturedAt             time.Time // newest capture of the readings that agree with the price
	Readings               int       // all readings of the (city, good)
	Conflict               bool      // some reading disagrees with the price
	EditedBy               *string   // set when the price comes from an edited reading
	PriceSource            Ref
	CurrentStockSource     *Ref
	MaxStockSource         *Ref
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

// weightTolerance absorbs rounding in sums of confidences, which are stored
// with single precision: weights closer than this tie.
const weightTolerance = 1e-6

func consensus(group []Reading) Price {
	// A stable order, so that equal readings always give the same answer.
	slices.SortFunc(group, func(a, b Reading) int {
		return cmp.Or(a.CapturedAt.Compare(b.CapturedAt),
			cmp.Compare(a.Ref.ObservationID, b.Ref.ObservationID), cmp.Compare(a.Ref.ReadingID, b.Ref.ReadingID))
	})

	price := Price{City: group[0].City, Item: group[0].Item, Readings: len(group)}
	var source *Reading
	if edit := latestEdit(group, EditorAdmin); edit != nil {
		source = edit
	} else if edit := latestEdit(group, EditorUploader); edit != nil {
		source = edit
	}
	if source != nil {
		price.Price, price.PricePct, price.EditedBy = source.Price, source.PricePct, source.EditedBy
	} else {
		win := vote(group)
		price.Price, price.PricePct = win.price, win.pct
	}

	var current, highest *Reading
	for i := range group {
		r := &group[i] // in capture order: later readings win ties
		if !price.Agrees(*r) {
			price.Conflict = true
		} else {
			price.CapturedAt = r.CapturedAt
			if price.EditedBy == nil && (source == nil || r.Confidence >= source.Confidence) {
				source = r
			}
		}
		if r.Stock != nil {
			current = r
			if highest == nil || *r.Stock >= *highest.Stock {
				highest = r
			}
		}
	}
	price.PriceSource = source.Ref
	if current != nil {
		price.CurrentStock, price.CurrentStockSource = current.Stock, &current.Ref
		price.CurrentStockCapturedAt = &current.CapturedAt
	}
	if highest != nil {
		price.MaxStock, price.MaxStockSource = highest.Stock, &highest.Ref
	}
	return price
}

// latestEdit returns the most recently edited reading of the group edited
// by editor, or nil.
func latestEdit(group []Reading, editor string) *Reading {
	var latest *Reading
	for i := range group {
		r := &group[i]
		if r.EditedBy != nil && *r.EditedBy == editor && (latest == nil || !r.EditedAt.Before(latest.EditedAt)) {
			latest = r
		}
	}
	return latest
}

// vote returns the (price, percentage) pair with the highest total weight
// of the readings, which are in capture order; a tie goes to the pair
// captured most recently.
func vote(group []Reading) pair {
	var pairs []pair // in order of their first reading, so that ties are decided the same way every time
	weight := map[pair]float64{}
	newest := map[pair]int{} // index of the pair's newest reading
	for i, r := range group {
		p := pair{r.Price, r.PricePct}
		if _, ok := weight[p]; !ok {
			pairs = append(pairs, p)
		}
		weight[p] += r.Confidence
		newest[p] = i
	}
	win := pairs[0]
	for _, p := range pairs[1:] {
		if w := weight[p]; w > weight[win]+weightTolerance ||
			(w > weight[win]-weightTolerance && newest[p] > newest[win]) {
			win = p
		}
	}
	return win
}
