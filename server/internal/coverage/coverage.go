// Package coverage tells which cities and goods have no price yet in the
// current cycle, from the price engine's prices.
package coverage

import (
	"cmp"
	"slices"
	"time"

	"uncharted-waters/server/internal/prices"
)

// City is how far the prices of one city are known.
type City struct {
	City         string
	Prices       int      // goods with a price
	ItemsMissing []string // goods without a price, in the order of the items given to Of
	Conflicts    int      // prices that some reading disagrees with
	// LastCapturedAt is the capture time of the city's newest reading with
	// a stock, where its current stocks come from; nil without a stock. The
	// vote on the price doesn't matter.
	LastCapturedAt *time.Time
}

// Coverage is how far the prices of all cities are known.
type Coverage struct {
	CitiesTotal, WithPrices, WithoutPrices int
	Cities                                 []City
}

// Of returns the coverage of the cities and goods by the prices, with one
// entry per city: cities without prices first, then by fewest prices, equal
// ones by name. Prices of cities or goods not listed are ignored.
func Of(cities, items []string, ps []prices.Price) Coverage {
	priced := map[prices.Key]prices.Price{}
	for _, p := range ps {
		priced[prices.Key{City: p.City, Item: p.Item}] = p
	}
	out := make([]City, 0, len(cities))
	for _, city := range cities {
		c := City{City: city, ItemsMissing: []string{}}
		for _, item := range items {
			p, ok := priced[prices.Key{City: city, Item: item}]
			if !ok {
				c.ItemsMissing = append(c.ItemsMissing, item)
				continue
			}
			c.Prices++
			if p.Conflict {
				c.Conflicts++
			}
			if t := p.CurrentStockCapturedAt; t != nil && (c.LastCapturedAt == nil || t.After(*c.LastCapturedAt)) {
				c.LastCapturedAt = t
			}
		}
		out = append(out, c)
	}
	slices.SortFunc(out, func(a, b City) int {
		return cmp.Or(cmp.Compare(a.Prices, b.Prices), cmp.Compare(a.City, b.City))
	})
	cov := Coverage{CitiesTotal: len(out), Cities: out}
	for _, c := range out {
		if c.Prices > 0 {
			cov.WithPrices++
		} else {
			cov.WithoutPrices++
		}
	}
	return cov
}
