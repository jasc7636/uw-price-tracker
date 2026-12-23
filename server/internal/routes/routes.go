// Package routes finds the most profitable trade routes from the price
// engine's prices.
//
// A route is a sequence of stops. At each stop the ship first sells, then
// buys for the next stop; at the last stop it only sells. Goods bought at a
// stop are sold at the next one, so a sailing from A to B gains
// price(B) − price(A) per unit. Goods already on board can be sold at any
// stop with a price for them; selling them counts their full sale price,
// and cargo left at the end counts as 0.
//
// A good is bought in a city only if its price there has a known current
// stock: cities buy every good but sell only some, and a price read from
// the Sell tab or the Products Info popup alone has no stock. Any price can
// be sold into.
//
// Quantities are limited by the free capacity and by the request's Mode:
// Ignore checks no stock, so sold-out goods are bought too; Current limits
// a purchase by the stock last seen, Restock by the highest stock seen this
// cycle. In both, a stock of 0 buys nothing, and each visit to a city may
// buy up to that stock: what an earlier visit bought isn't subtracted.
// Each sailing's hold is filled greedily by gain per unit of weight. Goods
// with an unknown weight are left out.
//
// Every stop trades something, except a requested start city: a stop that
// neither sells nor buys would be a detour. The last stop sells something.
// Routes are ranked by net gain: the search is exact over the choice of
// cities and of where to sell the goods on board.
package routes

import (
	"cmp"
	"container/heap"
	"errors"
	"fmt"
	"math"
	"math/bits"
	"slices"

	"uncharted-waters/server/internal/prices"
)

// MaxGoodsOnBoard is the most different goods on board that a search
// takes: each doubles its work.
const MaxGoodsOnBoard = 8

var (
	// ErrOverCapacity means the goods on board weigh more than the capacity.
	ErrOverCapacity = errors.New("the goods on board weigh more than the capacity")
	// ErrTooManyGoods means more than MaxGoodsOnBoard different goods on
	// board can be sold somewhere.
	ErrTooManyGoods = fmt.Errorf("more than %d different goods on board", MaxGoodsOnBoard)
)

// Request is what a member asks for.
type Request struct {
	Capacity int            // total cargo weight
	From     string         // start city; empty to start anywhere
	Legs     int            // most sailings
	OnBoard  map[string]int // goods already on board, by quantity
	Stock    Mode           // how a city's stock limits purchases
	Limit    int            // most routes
}

// Mode is how a city's stock limits purchases. In every mode a good is
// bought only where its stock is known. The zero value, Current, is the
// default.
type Mode int

const (
	// Current limits a purchase by the stock last seen. It must stay first,
	// as the zero value.
	Current Mode = iota
	// Ignore doesn't check stock: only the capacity limits a purchase.
	Ignore
	// Restock limits a purchase by the highest stock seen this cycle, at
	// every visit, as if the city were restocked each time.
	Restock
)

// Trade is a sale or a purchase of one good at one stop.
type Trade struct {
	Item     string
	Quantity int
	Price    int // per unit, in this city
}

// Amount is quantity × price.
func (t Trade) Amount() int { return t.Quantity * t.Price }

// Stop is one city of a route: what is sold there, then what is bought for
// the next stop.
type Stop struct {
	City      string
	Sell, Buy []Trade
}

// Route is a sequence of stops.
type Route struct {
	NetGain  int // all sales minus all purchases
	Stops    []Stop
	Warnings []string
}

// Find returns the best routes by net gain, at most req.Limit of them.
// weights holds every good's weight, nil while unknown.
func Find(ps []prices.Price, weights map[string]*int, req Request) ([]Route, error) {
	s, err := newSearch(ps, weights, req)
	if err != nil {
		return nil, err
	}
	return s.best(), nil
}

// none marks a state from which no valid route continues; unknown, a state
// not yet worked out.
const (
	none    = math.MinInt
	unknown = math.MinInt + 1
)

// search holds the market and the memoised best values of one request.
type search struct {
	req     Request
	cities  []string // the cities with prices, and the start city; by name
	from    int      // index of the start city, or -1
	price   map[prices.Key]prices.Price
	weights map[string]*int

	// Goods on board that some city buys, in name order; a mask of them is
	// a set of goods still on board.
	goods        []string
	quantities   []int
	all          uint      // every good of goods
	sellableAt   []uint    // per city, the goods of goods it has a price for
	sales        []int     // per (city, mask): what selling the goods of mask brings
	freeOf       []int     // per mask, the capacity left by the goods on board
	weightless   []string  // goods with an unknown weight, by name
	weightlessOn []string  // of those, the ones on board
	buys         [][]offer // per (from, to) city pair, by gain per weight

	gains []int // per (from, to, mask): gain of the sailing; -1 until known
	value []int // per (stop, city, mask, arrived with cargo); see bestFrom
	leave []int // per (stop, city, mask, must trade); see bestLeave
}

// offer is a good worth buying in one city for selling in another.
type offer struct {
	item      string
	weight    int
	buy, sell int
	limit     int // most units to buy
}

func newSearch(ps []prices.Price, weights map[string]*int, req Request) (*search, error) {
	s := &search{req: req, from: -1, price: map[prices.Key]prices.Price{}, weights: weights}
	seen := map[string]bool{}
	for _, p := range ps {
		s.price[prices.Key{City: p.City, Item: p.Item}] = p
		if !seen[p.City] {
			seen[p.City] = true
			s.cities = append(s.cities, p.City)
		}
	}
	if req.From != "" && !seen[req.From] {
		s.cities = append(s.cities, req.From)
	}
	slices.Sort(s.cities)
	if req.From != "" {
		s.from = slices.Index(s.cities, req.From)
	}

	for item, w := range weights {
		if w == nil {
			s.weightless = append(s.weightless, item)
		}
	}
	slices.Sort(s.weightless)

	// Goods on board: their weight must fit; those some city buys may be
	// sold on the way, the others stay on board.
	fixed := 0
	for _, item := range sortedKeys(req.OnBoard) {
		q := req.OnBoard[item]
		if q <= 0 {
			continue
		}
		if weights[item] == nil {
			s.weightlessOn = append(s.weightlessOn, item)
			continue
		}
		weight := *weights[item]
		if q > req.Capacity || fixed+q*weight > req.Capacity {
			return nil, ErrOverCapacity
		}
		fixed += q * weight
		if slices.ContainsFunc(s.cities, func(c string) bool { return s.has(c, item) }) {
			s.goods = append(s.goods, item)
			s.quantities = append(s.quantities, q)
		}
	}
	if len(s.goods) > MaxGoodsOnBoard {
		return nil, ErrTooManyGoods
	}
	masks := 1 << len(s.goods)
	s.all = uint(masks - 1)
	s.freeOf = make([]int, masks)
	for m := range masks {
		s.freeOf[m] = req.Capacity - fixed
		for i, item := range s.goods {
			if m&(1<<i) == 0 {
				s.freeOf[m] += s.quantities[i] * *weights[item] // sold: frees its weight
			}
		}
	}
	s.sellableAt = make([]uint, len(s.cities))
	s.sales = make([]int, len(s.cities)*masks)
	for c, city := range s.cities {
		for i, item := range s.goods {
			if s.has(city, item) {
				s.sellableAt[c] |= 1 << i
			}
		}
		for m := 1; m < masks; m++ {
			i := bits.TrailingZeros(uint(m)) // the sale of m is that of m without good i, plus good i's
			s.sales[c*masks+m] = s.sales[c*masks+(m&^(1<<i))] +
				s.quantities[i]*s.price[prices.Key{City: city, Item: s.goods[i]}].Price
		}
	}

	n := len(s.cities)
	s.buys = make([][]offer, n*n)
	for a := range n {
		for b := range n {
			if a != b {
				s.buys[a*n+b] = s.offers(s.cities[a], s.cities[b])
			}
		}
	}
	s.gains = filled(n*n*masks, -1)
	states := (req.Legs + 1) * n * masks * 2
	s.value = filled(states, unknown)
	s.leave = filled(states, unknown)
	return s, nil
}

func (s *search) has(city, item string) bool {
	_, ok := s.price[prices.Key{City: city, Item: item}]
	return ok
}

// purchaseLimit returns the most units of p's good that its city sells on a
// visit, and whether it sells any. Only a price with a known stock is a buy
// offer, since the Sell tab and the Products Info popup show prices of goods
// a city may not sell. The mode says which stock limits the quantity: in
// Current and Restock a good without any isn't bought; in Ignore only the
// capacity limits it.
func (s *search) purchaseLimit(p prices.Price) (int, bool) {
	stock := p.CurrentStock
	if s.req.Stock == Restock {
		stock = p.MaxStock
	}
	switch {
	case p.CurrentStock == nil || stock == nil:
		return 0, false
	case s.req.Stock == Ignore:
		return math.MaxInt, true
	default:
		return *stock, *stock > 0
	}
}

// offers returns the goods worth buying in city a for selling in city b,
// best gain per weight first.
func (s *search) offers(a, b string) []offer {
	var out []offer
	for item, w := range s.weights {
		buy, ok := s.price[prices.Key{City: a, Item: item}]
		sell, ok2 := s.price[prices.Key{City: b, Item: item}]
		if !ok || !ok2 || w == nil || sell.Price <= buy.Price {
			continue
		}
		limit, sold := s.purchaseLimit(buy)
		if !sold {
			continue
		}
		out = append(out, offer{item: item, weight: *w, buy: buy.Price, sell: sell.Price, limit: limit})
	}
	slices.SortFunc(out, func(x, y offer) int {
		// (x.sell−x.buy)/x.weight against (y.sell−y.buy)/y.weight, descending.
		return cmp.Or(cmp.Compare((y.sell-y.buy)*x.weight, (x.sell-x.buy)*y.weight), cmp.Compare(x.item, y.item))
	})
	return out
}

// fill returns the purchases in city a for city b with free capacity.
func (s *search) fill(a, b, free int) []Trade {
	var out []Trade
	for _, o := range s.buys[a*len(s.cities)+b] {
		q := min(o.limit, free/o.weight)
		if q > 0 {
			out = append(out, Trade{Item: o.item, Quantity: q, Price: o.buy})
			free -= q * o.weight
		}
	}
	return out
}

// gain is the gain of sailing from city a to city b with the goods of mask
// still on board.
func (s *search) gain(a, b int, mask uint) int {
	i := (a*len(s.cities)+b)<<len(s.goods) | int(mask)
	if s.gains[i] < 0 {
		g := 0
		free := s.freeOf[mask]
		for _, o := range s.buys[a*len(s.cities)+b] {
			q := min(o.limit, free/o.weight)
			g += q * (o.sell - o.buy)
			free -= q * o.weight
		}
		s.gains[i] = g
	}
	return s.gains[i]
}

// sale is what selling the goods of mask in city c brings; c must have a
// price for each.
func (s *search) sale(c int, mask uint) int {
	return s.sales[c<<len(s.goods)|int(mask)]
}

// state indexes the memos of bestFrom and bestLeave.
func (s *search) state(stop, c int, mask uint, set bool) int {
	return ((stop*len(s.cities)+c)<<len(s.goods)|int(mask))<<1 | flag(set)
}

// bestFrom is the most a route can still gain from arriving at stop (0 for
// the start) in city c with the goods of mask on board, having sold the
// cargo bought for it if cargo is set; none if no route continues.
func (s *search) bestFrom(stop, c int, mask uint, cargo bool) int {
	i := s.state(stop, c, mask, cargo)
	if s.value[i] != unknown {
		return s.value[i]
	}
	best := none
	sellable := mask & s.sellableAt[c]
	for sold := sellable; ; sold = (sold - 1) & sellable {
		sale := s.sale(c, sold)
		traded := cargo || sold != 0
		if stop > 0 && traded {
			best = max(best, sale)
		}
		if v := s.bestLeave(stop, c, mask&^sold, s.mustTrade(stop, traded)); v != none {
			best = max(best, sale+v)
		}
		if sold == 0 {
			break
		}
	}
	s.value[i] = best
	return best
}

// mustTrade reports whether a stop that sold nothing yet must buy something
// to sail on: every stop trades, except a requested start city.
func (s *search) mustTrade(stop int, traded bool) bool {
	return !traded && (stop > 0 || s.from < 0)
}

// bestLeave is the most a route can still gain by sailing on from stop in
// city c with the goods of mask on board, buying something if mustTrade;
// none if it can't.
func (s *search) bestLeave(stop, c int, mask uint, mustTrade bool) int {
	if stop >= s.req.Legs {
		return none
	}
	i := s.state(stop, c, mask, mustTrade)
	if s.leave[i] != unknown {
		return s.leave[i]
	}
	best := none
	for next := range s.cities {
		if next == c {
			continue
		}
		g := s.gain(c, next, mask)
		if mustTrade && g == 0 {
			continue
		}
		if v := s.bestFrom(stop+1, next, mask, g > 0); v != none {
			best = max(best, g+v)
		}
	}
	s.leave[i] = best
	return best
}

// prefix is the start of routes, a sequence of cities, in the best-first
// search. Once popped it knows, for every way the goods on board can have
// been sold so far, the most gained. Its states are indexed mask<<1 | flag:
// on arrival at its last city, mask is what is on board and flag whether
// cargo bought for it was sold; after selling there, mask is what is left
// and flag whether the city traded so far.
type prefix struct {
	bound  int // the most any route beginning with it gains, exactly
	seq    int
	stop   int // index of its last city in the route
	city   int // its last city
	done   bool
	parent *prefix

	arrived []int  // most gained on arrival; none if it can't be
	via     []bool // per arrival state: the flag of the parent's state it came from
	left    []int  // most gained after selling; none if it can't be
	source  []int  // per state after selling: the arrival state it came from
	sold    []uint // per state after selling: the goods sold
}

type queue []*prefix

func (q queue) Len() int { return len(q) }
func (q queue) Less(i, j int) bool {
	// Ties go to the newest prefix, so that a route is finished before others
	// as good are begun.
	return q[i].bound > q[j].bound || q[i].bound == q[j].bound && q[i].seq > q[j].seq
}
func (q queue) Swap(i, j int) { q[i], q[j] = q[j], q[i] }
func (q *queue) Push(x any)   { *q = append(*q, x.(*prefix)) }
func (q *queue) Pop() any {
	old := *q
	n := old[len(old)-1]
	*q = old[:len(old)-1]
	return n
}

// best enumerates the sequences of cities in order of the gain of their
// best route. Every bound is exact, so routes come out ranked, each
// sequence once.
func (s *search) best() []Route {
	q := &queue{}
	seq := 0
	push := func(p *prefix) {
		seq++
		p.seq = seq
		heap.Push(q, p)
	}
	for c := range s.cities {
		if s.from >= 0 && c != s.from {
			continue
		}
		if v := s.bestFrom(0, c, s.all, false); v != none {
			push(&prefix{bound: v, city: c})
		}
	}
	var out []Route
	for q.Len() > 0 && len(out) < s.req.Limit {
		p := heap.Pop(q).(*prefix)
		if p.done {
			out = append(out, s.route(p))
			continue
		}
		s.expand(p)
		if p.stop > 0 {
			end := none
			for mask := range int(s.all) + 1 {
				end = max(end, p.left[mask<<1|1]) // the last stop sold something
			}
			if end != none {
				push(&prefix{bound: end, stop: p.stop, city: p.city, done: true, parent: p})
			}
		}
		if p.stop == s.req.Legs {
			continue
		}
		for next := range s.cities {
			if next == p.city {
				continue
			}
			bound := none
			for i, v := range p.left {
				mask, traded := uint(i>>1), i&1 == 1
				g := s.gain(p.city, next, mask)
				if v == none || s.mustTrade(p.stop, traded) && g == 0 {
					continue
				}
				if rest := s.bestFrom(p.stop+1, next, mask, g > 0); rest != none {
					bound = max(bound, v+g+rest)
				}
			}
			if bound != none {
				push(&prefix{bound: bound, stop: p.stop + 1, city: next, parent: p})
			}
		}
	}
	return out
}

// expand works out the states of p from its parent's.
func (s *search) expand(p *prefix) {
	n := 2 << len(s.goods)
	p.arrived, p.via = filled(n, none), make([]bool, n)
	if q := p.parent; q == nil {
		p.arrived[int(s.all)<<1] = 0
	} else {
		for i, v := range q.left {
			mask, traded := uint(i>>1), i&1 == 1
			g := s.gain(q.city, p.city, mask)
			if v == none || s.mustTrade(q.stop, traded) && g == 0 {
				continue
			}
			j := int(mask)<<1 | flag(g > 0)
			if v+g > p.arrived[j] {
				p.arrived[j], p.via[j] = v+g, traded
			}
		}
	}
	p.left, p.source, p.sold = filled(n, none), make([]int, n), make([]uint, n)
	for i, v := range p.arrived {
		if v == none {
			continue
		}
		mask, cargo := uint(i>>1), i&1 == 1
		sellable := mask & s.sellableAt[p.city]
		for sold := sellable; ; sold = (sold - 1) & sellable {
			j := int(mask&^sold)<<1 | flag(cargo || sold != 0)
			if w := v + s.sale(p.city, sold); w > p.left[j] {
				p.left[j], p.source[j], p.sold[j] = w, i, sold
			}
			if sold == 0 {
				break
			}
		}
	}
}

func flag(b bool) int {
	if b {
		return 1
	}
	return 0
}

// route spells out the best route of the done prefix d.
func (s *search) route(d *prefix) Route {
	var path []*prefix // the cities in order
	for p := d.parent; p != nil; p = p.parent {
		path = append(path, p)
	}
	slices.Reverse(path)
	k := len(path)
	held := make([]uint, k) // per stop, the goods on board when leaving
	sold := make([]uint, k) // per stop, the goods on board sold there

	last := path[k-1]
	j := -1
	for mask := range int(s.all) + 1 {
		if i := mask<<1 | 1; j < 0 || last.left[i] > last.left[j] {
			j = i
		}
	}
	for stop := k - 1; stop >= 0; stop-- {
		p := path[stop]
		held[stop], sold[stop] = uint(j>>1), p.sold[j]
		i := p.source[j]
		j = i&^1 | flag(p.via[i]) // the parent's state after selling
	}

	r := Route{NetGain: d.bound, Stops: make([]Stop, k)}
	for i, p := range path {
		stop := Stop{City: s.cities[p.city], Sell: []Trade{}, Buy: []Trade{}}
		if i > 0 { // the cargo bought at the previous stop
			for _, t := range s.fill(path[i-1].city, p.city, s.freeOf[held[i-1]]) {
				stop.Sell = addTrade(stop.Sell, Trade{Item: t.Item, Quantity: t.Quantity,
					Price: s.price[prices.Key{City: stop.City, Item: t.Item}].Price})
			}
		}
		for g, item := range s.goods {
			if sold[i]&(1<<g) != 0 {
				stop.Sell = addTrade(stop.Sell, Trade{Item: item, Quantity: s.quantities[g],
					Price: s.price[prices.Key{City: stop.City, Item: item}].Price})
			}
		}
		if i+1 < k {
			stop.Buy = append(stop.Buy, s.fill(p.city, path[i+1].city, s.freeOf[held[i]])...)
		}
		r.Stops[i] = stop
	}
	r.Warnings = s.warnings(r)
	return r
}

// addTrade adds t to trades, merging it with a trade of the same good.
func addTrade(trades []Trade, t Trade) []Trade {
	for i := range trades {
		if trades[i].Item == t.Item {
			trades[i].Quantity += t.Quantity
			return trades
		}
	}
	return append(trades, t)
}

// warnings tells which parts of the route are uncertain, in the order of
// its trades: prices with conflicting readings. Then the goods left out for
// their unknown weight where they would have mattered: on board, or worth
// buying for a sailing.
func (s *search) warnings(r Route) []string {
	out := []string{}
	add := func(w string) {
		if !slices.Contains(out, w) {
			out = append(out, w)
		}
	}
	for _, stop := range r.Stops {
		for _, t := range stop.Sell {
			if s.price[prices.Key{City: stop.City, Item: t.Item}].Conflict {
				add(conflicting(t.Item, stop.City))
			}
		}
		for _, t := range stop.Buy {
			if s.price[prices.Key{City: stop.City, Item: t.Item}].Conflict {
				add(conflicting(t.Item, stop.City))
			}
		}
	}
	for _, item := range s.weightless {
		if slices.Contains(s.weightlessOn, item) || s.worthBuying(r, item) {
			add(fmt.Sprintf("Weight of %s unknown, left out of routes", item))
		}
	}
	return out
}

func conflicting(item, city string) string {
	return fmt.Sprintf("Price for %s in %s has conflicting readings", item, city)
}

// worthBuying reports whether some sailing of the route would gain from
// item, were its weight known.
func (s *search) worthBuying(r Route, item string) bool {
	for i := 0; i+1 < len(r.Stops); i++ {
		buy, ok := s.price[prices.Key{City: r.Stops[i].City, Item: item}]
		sell, ok2 := s.price[prices.Key{City: r.Stops[i+1].City, Item: item}]
		if _, sold := s.purchaseLimit(buy); ok && ok2 && sell.Price > buy.Price && sold {
			return true
		}
	}
	return false
}

func filled(n, v int) []int {
	s := make([]int, n)
	for i := range s {
		s[i] = v
	}
	return s
}

func sortedKeys(m map[string]int) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	return keys
}
