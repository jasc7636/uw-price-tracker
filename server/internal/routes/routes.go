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
// Ignore checks no stock, so sold-out goods are bought too. Current limits a
// purchase by the stock last seen, less what the route bought of that good
// in that city on earlier visits; sales add nothing, and cities don't affect
// each other. Restock limits it by the highest stock seen this cycle, at
// every visit. In both, what is left is 0 or less buys nothing. Each
// sailing's hold is filled greedily by gain per unit of weight, and holds
// nothing back for a later visit. Goods with an unknown weight are left out.
//
// The order of a stop's purchases is part of the API contract: the order the
// hold was filled, best gain per unit of weight first, ties by the good's
// name. Buying each in turn, as many as the free hold and the purchase limit
// allow, gives exactly the stated quantities.
//
// Every stop trades something, except a requested start city: a stop that
// neither sells nor buys would be a detour. The last stop sells something.
// Routes are ranked by net gain. In Ignore and Restock the search is exact
// over the choice of cities and of where to sell the goods on board. In
// Current, what a sailing can buy depends on the route so far, and an exact
// search takes far too long: it goes sailing by sailing and on from the most
// promising beginnings only, and stops sailing on once the request's time
// limit is up, so it finds good routes, not necessarily the best.
package routes

import (
	"cmp"
	"container/heap"
	"errors"
	"fmt"
	"maps"
	"math"
	"math/bits"
	"slices"
	"time"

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

	// In Current mode, once TimeLimit has passed on Clock (time.Now if nil)
	// after a sailing, routes sail no further. 0 means no limit.
	Clock     func() time.Time
	TimeLimit time.Duration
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
	City string
	Sell []Trade
	Buy  []Trade // in the order the hold was filled; see the package comment
}

// Route is a sequence of stops.
type Route struct {
	NetGain  int // all sales minus all purchases
	Stops    []Stop
	Warnings []string
}

// Found is the answer to a Request.
type Found struct {
	Routes []Route
	// Legs is how many sailings the routes were searched for: the request's
	// Legs, unless the time limit stopped the search after fewer.
	Legs int
}

// Find returns the best routes by net gain, at most req.Limit of them; in
// Current mode good ones, not necessarily the best.
// weights holds every good's weight, nil while unknown.
func Find(ps []prices.Price, weights map[string]*int, req Request) (Found, error) {
	s, err := newSearch(ps, weights, req)
	if err != nil {
		return Found{}, err
	}
	if req.Stock == Current {
		return s.beam(), nil
	}
	return Found{Routes: s.best(), Legs: req.Legs}, nil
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

	gains  []int // per (from, to, mask): gain of the sailing; -1 until known
	uppers []int // per (from, to, mask): the most it can gain in Current mode; -1 until known
	value  []int // per (stop, city, mask, arrived with cargo); see bestFrom
	leave  []int // per (stop, city, mask, must trade); see bestLeave

	arrived, left []plan // scratch space of expand, per state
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
	if req.Stock == Current {
		s.uppers = filled(n*n*masks, -1)
	}
	states := (req.Legs + 1) * n * masks * 2
	s.value = filled(states, unknown)
	s.leave = filled(states, unknown)
	s.arrived, s.left = make([]plan, 2*masks), make([]plan, 2*masks)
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

// load fills the hold in city a for city b with free capacity and returns
// the gain; it adds the purchases to out unless out is nil. taken is what
// earlier visits bought in a, by good; nil if nothing.
func (s *search) load(a, b, free int, taken map[string]int, out *[]Trade) int {
	g := 0
	for _, o := range s.buys[a*len(s.cities)+b] {
		q := min(o.limit-taken[o.item], free/o.weight)
		if q > 0 {
			if out != nil {
				*out = append(*out, Trade{Item: o.item, Quantity: q, Price: o.buy})
			}
			g += q * (o.sell - o.buy)
			free -= q * o.weight
		}
	}
	return g
}

// gain is the gain of sailing from city a to city b with the goods of mask
// still on board, buying up to the full limits.
func (s *search) gain(a, b int, mask uint) int {
	i := (a*len(s.cities)+b)<<len(s.goods) | int(mask)
	if s.gains[i] < 0 {
		s.gains[i] = s.load(a, b, s.freeOf[mask], nil, nil)
	}
	return s.gains[i]
}

// upper is the most that sailing from city a to city b with the goods of
// mask on board can gain, whatever the route bought before. In Ignore and
// Restock that is its gain. In Current, earlier purchases lower the limits,
// and filling the hold greedily with whole units may then gain more than
// with the full limits; filling it with the full limits and a fraction of
// the last good that fits gains at least as much as any such fill. The beam
// ranks beginnings by it.
func (s *search) upper(a, b int, mask uint) int {
	if s.uppers == nil {
		return s.gain(a, b, mask)
	}
	i := (a*len(s.cities)+b)<<len(s.goods) | int(mask)
	if s.uppers[i] < 0 {
		g, free := 0, s.freeOf[mask]
		for _, o := range s.buys[a*len(s.cities)+b] {
			if o.limit > free/o.weight {
				g += free/o.weight*(o.sell-o.buy) + free%o.weight*(o.sell-o.buy)/o.weight
				break
			}
			g += o.limit * (o.sell - o.buy)
			free -= o.limit * o.weight
		}
		s.uppers[i] = g
	}
	return s.uppers[i]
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
// cargo bought for it if cargo is set; none if no route continues. In
// Current mode, where what is left to buy depends on the route so far, it
// is only an upper bound: see upper.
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
		g := s.upper(c, next, mask)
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

// prefix is the start of routes, a sequence of cities. Once expanded it
// holds its plans.
type prefix struct {
	// bound is the most a route beginning with it gains: exact in the
	// best-first search, an estimate that ranks beginnings in Current mode.
	bound   int
	seq     int
	stop    int  // index of its last city in the route
	city    int  // its last city
	revisit bool // whether its last city comes earlier in it too
	parent  *prefix
	end     *plan // for a finished route: the plan of its last stop

	plans []plan // by state; final once expanded, as plans of children point into it
}

// plan is the best way found of trading along a prefix that ends in its
// state: where it sold which goods on board, and so what it bought. The
// state is mask<<1 | flag after selling in the prefix's last city: mask is
// what is left on board, and flag whether the city traded so far. Before
// selling, an arrival state has the goods on board on arrival and whether
// cargo bought for the city was sold.
type plan struct {
	value  int // gained so far; none for no plan
	state  int
	sold   uint // the goods on board sold in the prefix's last city
	from   *plan
	bought []Trade            // in the previous city, for this one; only if kept
	kept   bool               // whether bought is set: in Current mode, on a repeat visit
	hist   map[prices.Key]int // what it bought, by city and good; nil until worked out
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

// starts returns the prefixes of the start cities.
func (s *search) starts() []*prefix {
	var out []*prefix
	for c := range s.cities {
		if s.from >= 0 && c != s.from {
			continue
		}
		if v := s.bestFrom(0, c, s.all, false); v != none {
			out = append(out, &prefix{bound: v, city: c})
		}
	}
	return out
}

// best enumerates the sequences of cities in order of the gain of their
// best route, for Ignore and Restock. Every bound is exact, so routes come
// out ranked, each sequence once.
func (s *search) best() []Route {
	q := &queue{}
	seq := 0
	push := func(p *prefix) {
		seq++
		p.seq = seq
		heap.Push(q, p)
	}
	for _, p := range s.starts() {
		push(p)
	}
	var out []Route
	for q.Len() > 0 && len(out) < s.req.Limit {
		p := heap.Pop(q).(*prefix)
		if p.end != nil {
			out = append(out, s.route(p))
			continue
		}
		s.expand(p)
		if d := s.finish(p); d != nil {
			push(d)
		}
		if p.stop == s.req.Legs {
			continue
		}
		for next := range s.cities {
			if c := s.child(p, next); c != nil {
				push(c)
			}
		}
	}
	return out
}

// beam finds routes sailing by sailing, for Current mode, where what is
// left to buy depends on the route so far and the bounds are only
// estimates. After each sailing it goes on from the beamWidth beginnings
// with the highest bounds, each with its keptPlans most promising plans; once
// the request's time limit is up, it stops sailing on. The routes come out
// ranked by net gain, each sequence once, but they need not be the best.
func (s *search) beam() Found {
	start := s.now()
	searched := s.req.Legs
	level := s.starts()
	for _, p := range level {
		s.expand(p)
		s.prune(p)
	}
	var done []*prefix
	for stop := 0; stop < s.req.Legs && len(level) > 0; stop++ {
		if stop > 0 && s.req.TimeLimit > 0 && s.now().Sub(start) >= s.req.TimeLimit {
			searched = stop
			break
		}
		var next []*prefix
		for _, p := range level {
			for c := range s.cities {
				if q := s.child(p, c); q != nil {
					next = append(next, q)
				}
			}
		}
		slices.SortStableFunc(next, byBound)
		level = next[:min(len(next), beamWidth)]
		for _, p := range level {
			s.expand(p)
			if d := s.finish(p); d != nil {
				done = append(done, d)
			}
			s.prune(p)
		}
	}
	slices.SortStableFunc(done, byBound)
	var out []Route
	for _, d := range done[:min(len(done), s.req.Limit)] {
		out = append(out, s.route(d))
	}
	return Found{Routes: out, Legs: searched}
}

// byBound orders prefixes by bound, highest first.
func byBound(a, b *prefix) int { return cmp.Compare(b.bound, a.bound) }

// Widths of the beam: found by comparing it with the exact search on full
// markets. Mostly it lost nothing; at 8 to 10 sailings it lost under 1 % at
// a rank on average, and at worst 7 % in one case.
const (
	beamWidth = 1000
	keptPlans = 2
)

func (s *search) now() time.Time {
	if s.req.Clock == nil {
		return time.Now()
	}
	return s.req.Clock()
}

// finish returns the expanded p as a finished route, with its best plan
// whose last stop sold something; nil if it has none.
func (s *search) finish(p *prefix) *prefix {
	if p.stop == 0 {
		return nil
	}
	var end *plan
	for i := range p.plans {
		if pl := &p.plans[i]; pl.state&1 == 1 && (end == nil || pl.value > end.value) {
			end = pl
		}
	}
	if end == nil {
		return nil
	}
	return &prefix{bound: end.value, stop: p.stop, city: p.city, parent: p, end: end}
}

// child returns the prefix that sails on from the expanded p to city next,
// with its bound; nil if no route goes on that way.
func (s *search) child(p *prefix, next int) *prefix {
	if next == p.city || p.stop == s.req.Legs {
		return nil
	}
	bound := none
	for i := range p.plans {
		pl := &p.plans[i]
		mask, traded := uint(pl.state>>1), pl.state&1 == 1
		g, _, _ := s.sail(p, pl, next, false)
		if s.mustTrade(p.stop, traded) && g == 0 {
			continue
		}
		if rest := s.bestFrom(p.stop+1, next, mask, g > 0); rest != none {
			bound = max(bound, pl.value+g+rest)
		}
	}
	if bound == none {
		return nil
	}
	return &prefix{bound: bound, stop: p.stop + 1, city: next, revisit: p.visits(next), parent: p}
}

// visits reports whether city c is one of p's.
func (p *prefix) visits(c int) bool {
	for ; p != nil; p = p.parent {
		if p.city == c {
			return true
		}
	}
	return false
}

// sail is the gain of sailing on from p's last city to city b after plan
// pl. With buy, it also returns the purchases, and whether they must be
// kept: in Current mode on a repeat visit, where earlier ones are subtracted.
func (s *search) sail(p *prefix, pl *plan, b int, buy bool) (int, []Trade, bool) {
	a, mask := p.city, uint(pl.state>>1)
	if s.req.Stock != Current || !p.revisit {
		return s.gain(a, b, mask), nil, false
	}
	taken := map[string]int{} // what earlier visits bought here
	for key, q := range s.history(p, pl) {
		if key.City == s.cities[a] {
			taken[key.Item] = q
		}
	}
	if !buy {
		return s.load(a, b, s.freeOf[mask], taken, nil), nil, true
	}
	out := []Trade{}
	g := s.load(a, b, s.freeOf[mask], taken, &out)
	return g, out, true
}

// history is everything plan pl of prefix p bought, by city and good.
func (s *search) history(p *prefix, pl *plan) map[prices.Key]int {
	if pl.hist == nil {
		if pl.from == nil {
			pl.hist = map[prices.Key]int{}
		} else {
			pl.hist = maps.Clone(s.history(p.parent, pl.from))
			for _, t := range s.purchases(p, pl) {
				pl.hist[prices.Key{City: s.cities[p.parent.city], Item: t.Item}] += t.Quantity
			}
		}
	}
	return pl.hist
}

// purchases is what plan pl of prefix p bought in the previous city for p's
// last one.
func (s *search) purchases(p *prefix, pl *plan) []Trade {
	if pl.kept {
		return pl.bought
	}
	var out []Trade
	s.load(p.parent.city, p.city, s.freeOf[pl.from.state>>1], nil, &out)
	return out
}

// expand works out the plans of p from its parent's: the best per state.
func (s *search) expand(p *prefix) {
	arrived, left := s.arrived, s.left // by arrival state, by state
	for i := range arrived {
		arrived[i].value, left[i].value = none, none
	}
	if q := p.parent; q == nil {
		arrived[int(s.all)<<1] = plan{state: int(s.all) << 1}
	} else {
		for i := range q.plans {
			pl := &q.plans[i]
			mask, traded := pl.state>>1, pl.state&1 == 1
			g, bought, kept := s.sail(q, pl, p.city, true)
			if s.mustTrade(q.stop, traded) && g == 0 {
				continue
			}
			j := mask<<1 | flag(g > 0)
			if v := pl.value + g; v > arrived[j].value {
				arrived[j] = plan{value: v, state: j, from: pl, bought: bought, kept: kept}
			}
		}
	}
	for i := range arrived {
		a := &arrived[i]
		if a.value == none {
			continue
		}
		mask, cargo := uint(a.state>>1), a.state&1 == 1
		sellable := mask & s.sellableAt[p.city]
		for sold := sellable; ; sold = (sold - 1) & sellable {
			j := int(mask&^sold)<<1 | flag(cargo || sold != 0)
			if v := a.value + s.sale(p.city, sold); v > left[j].value {
				left[j] = *a
				left[j].value, left[j].state, left[j].sold = v, j, sold
			}
			if sold == 0 {
				break
			}
		}
	}
	for i := range left {
		if left[i].value != none {
			p.plans = append(p.plans, left[i])
		}
	}
}

// prune keeps, of the expanded and finished p, the keptPlans plans that may
// gain the most by sailing on.
func (s *search) prune(p *prefix) {
	type ranked struct{ bound, i int }
	var rs []ranked
	for i := range p.plans {
		pl := &p.plans[i]
		if v := s.bestLeave(p.stop, p.city, uint(pl.state>>1), s.mustTrade(p.stop, pl.state&1 == 1)); v != none {
			rs = append(rs, ranked{pl.value + v, i})
		}
	}
	slices.SortStableFunc(rs, func(a, b ranked) int { return cmp.Compare(b.bound, a.bound) })
	rs = rs[:min(len(rs), keptPlans)]
	slices.SortFunc(rs, func(a, b ranked) int { return cmp.Compare(a.i, b.i) })
	kept := make([]plan, len(rs))
	for k, r := range rs {
		kept[k] = p.plans[r.i]
	}
	p.plans = kept
}

func flag(b bool) int {
	if b {
		return 1
	}
	return 0
}

// route spells out the best route of the finished prefix d.
func (s *search) route(d *prefix) Route {
	var path []*prefix // the cities in order
	var plans []*plan  // and the plan at each
	for p, pl := d.parent, d.end; p != nil; p, pl = p.parent, pl.from {
		path, plans = append(path, p), append(plans, pl)
	}
	slices.Reverse(path)
	slices.Reverse(plans)
	k := len(path)

	r := Route{NetGain: d.bound, Stops: make([]Stop, k)}
	for i, p := range path {
		stop := Stop{City: s.cities[p.city], Sell: []Trade{}, Buy: []Trade{}}
		if i > 0 { // the cargo bought at the previous stop
			for _, t := range s.purchases(p, plans[i]) {
				stop.Sell = addTrade(stop.Sell, Trade{Item: t.Item, Quantity: t.Quantity,
					Price: s.price[prices.Key{City: stop.City, Item: t.Item}].Price})
			}
		}
		for g, item := range s.goods {
			if plans[i].sold&(1<<g) != 0 {
				stop.Sell = addTrade(stop.Sell, Trade{Item: item, Quantity: s.quantities[g],
					Price: s.price[prices.Key{City: stop.City, Item: item}].Price})
			}
		}
		if i+1 < k {
			stop.Buy = append(stop.Buy, s.purchases(path[i+1], plans[i+1])...)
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
