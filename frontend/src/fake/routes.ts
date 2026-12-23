// The fake's trade routes, from its prices. They follow the rules of the API
// contract, but the search is simpler than the server's: it goes on from the
// best beginnings only, and goods on board are sold at the first stop with a
// price for them. The same prices always give the same routes.
import rules from '../../../rules/rules.json'
import type { City, Item, Price, Route, RouteStop, StockMode, Trade } from '../api/types'

const WEIGHTS = new Map(rules.items.map((i) => [i.name, i.weight]))
const MAX_LEGS = 10
const MAX_LIMIT = 50
const MAX_GOODS_ON_BOARD = 8
/** How many beginnings the search goes on from, per sailing. */
const MAX_BEGINNINGS = 500

const STOCK_MODES: StockMode[] = ['ignore', 'current', 'restock']

interface RouteRequest {
  capacity: number
  from: City | null
  legs: number
  onBoard: Map<Item, number>
  stock: StockMode
  limit: number
}

type Refusal = { status: 400 | 422; type: string; detail: string }

const badRequest = (detail: string): Refusal => ({ status: 400, type: 'bad-request', detail })
const invalid = (detail: string): Refusal => ({ status: 422, type: 'validation', detail })

/** What the query asks for, or why the server would refuse it. */
function readRequest(params: URLSearchParams): RouteRequest | Refusal {
  const whole = (name: string, missing: number, max: number) => {
    const text = params.get(name)
    const value = text === null ? missing : /^\d+$/.test(text) ? Number(text) : 0
    return value >= 1 && value <= max ? value : null
  }
  const capacity = whole('capacity', 0, Number.MAX_SAFE_INTEGER)
  if (capacity === null) return badRequest('capacity must be at least 1.')
  const legs = whole('legs', 1, MAX_LEGS)
  if (legs === null) return badRequest(`legs must be between 1 and ${MAX_LEGS}.`)
  const limit = whole('limit', 10, MAX_LIMIT)
  if (limit === null) return badRequest(`limit must be between 1 and ${MAX_LIMIT}.`)
  const from = params.get('from')
  if (from !== null && !rules.cities.includes(from)) return badRequest(`Unknown city "${from}".`)
  const stock = params.get('stock') ?? 'current'
  if (!STOCK_MODES.includes(stock as StockMode)) return badRequest(`Unknown stock "${stock}": use ignore, current or restock.`)

  const onBoard = new Map<Item, number>()
  for (const entry of params.getAll('items')) {
    const [, name, quantity] = entry.match(/^(.+):(\d+)$/) ?? []
    if (!name) return badRequest(`items: "${entry}" isn't <item>:<quantity>.`)
    if (!WEIGHTS.has(name)) return badRequest(`items: unknown good "${name}".`)
    if (Number(quantity) > 0) onBoard.set(name as Item, (onBoard.get(name as Item) ?? 0) + Number(quantity))
  }
  if (weightOf(onBoard) > capacity) return invalid('The goods on board weigh more than the capacity.')
  if (onBoard.size > MAX_GOODS_ON_BOARD) return invalid(`Routes take at most ${MAX_GOODS_ON_BOARD} different goods on board.`)
  return { capacity, from: from as City | null, legs, onBoard, stock: stock as StockMode, limit }
}

const weightOf = (goods: Map<Item, number>) => [...goods].reduce((sum, [item, quantity]) => sum + quantity * WEIGHTS.get(item)!, 0)

/** The start of a route. Its last stop has sold, but not bought yet. */
interface Beginning {
  gain: number
  stops: RouteStop[]
  onBoard: Map<Item, number>
}

const trade = (item: Item, quantity: number, price: number): Trade => ({ item, quantity, price, amount: quantity * price })
const total = (trades: Trade[]) => trades.reduce((sum, t) => sum + t.amount, 0)
const cities = (b: Beginning) => b.stops.map((s) => s.city).join('|')
const bestFirst = (a: Beginning, b: Beginning) => b.gain - a.gain || (cities(a) < cities(b) ? -1 : 1)

function search(prices: Price[], { capacity, from, legs, onBoard, stock, limit }: RouteRequest): Route[] {
  const market = new Map<City, Map<Item, Price>>()
  for (const p of prices) market.set(p.city, (market.get(p.city) ?? new Map<Item, Price>()).set(p.item, p))
  const priceOf = (city: City, item: Item) => market.get(city)?.get(item)

  /** The most units of a good a city sells on a visit. Only a known stock shows that a city sells a good. */
  const purchaseLimit = (p: Price) =>
    p.current_stock == null ? 0 : stock === 'ignore' ? Infinity : stock === 'restock' ? (p.max_stock ?? 0) : p.current_stock

  /** What a beginning already bought of a good in a city: in current mode, that is no longer for sale there. */
  const bought = (b: Beginning, city: City, item: Item) =>
    stock !== 'current' ? 0 : b.stops.filter((s) => s.city === city).reduce((sum, s) => sum + (s.buy.find((t) => t.item === item)?.quantity ?? 0), 0)

  /** What a beginning buys in its last city for another, best gain per weight first. */
  function purchases(before: Beginning, b: City, free: number): Trade[] {
    const a = before.stops.at(-1)!.city
    const left = (p: Price) => purchaseLimit(p) - bought(before, a, p.item)
    const offers = [...(market.get(a)?.values() ?? [])].flatMap((p) => {
      const gain = (priceOf(b, p.item)?.price ?? 0) - p.price
      const weight = WEIGHTS.get(p.item)!
      return gain > 0 && left(p) > 0 ? [{ p, weight, worth: gain / weight }] : []
    })
    offers.sort((x, y) => y.worth - x.worth || x.p.item.localeCompare(y.p.item))
    return offers.flatMap(({ p, weight }) => {
      const quantity = Math.min(Math.floor(free / weight), left(p))
      free -= quantity * weight
      return quantity > 0 ? [trade(p.item, quantity, p.price)] : []
    })
  }

  /** Arrives in a city with what was bought for it, and sells. */
  function arrive(before: Beginning | null, city: City, cargo: Trade[]): Beginning {
    const held = before?.onBoard ?? onBoard
    const selling = new Map(cargo.map((t) => [t.item, t.quantity]))
    for (const [item, quantity] of held) if (priceOf(city, item)) selling.set(item, (selling.get(item) ?? 0) + quantity)
    const sell = [...selling].map(([item, quantity]) => trade(item, quantity, priceOf(city, item)!.price))
    const stops = before ? [...before.stops.slice(0, -1), { ...before.stops.at(-1)!, buy: cargo }] : []
    return {
      gain: (before?.gain ?? 0) - total(cargo) + total(sell),
      stops: [...stops, { city, sell, buy: [] }],
      onBoard: new Map([...held].filter(([item]) => !priceOf(city, item))),
    }
  }

  const found: Beginning[] = []
  let beginnings = (from ? [from] : [...market.keys()]).map((city) => arrive(null, city, []))
  for (let leg = 1; leg <= legs; leg++) {
    beginnings = beginnings
      .flatMap((b) => {
        const here = b.stops.at(-1)!
        return [...market.keys()].flatMap((next) => {
          if (next === here.city) return []
          const cargo = purchases(b, next, capacity - weightOf(b.onBoard))
          // Every stop trades something, except a start city that was asked for.
          const idle = cargo.length === 0 && here.sell.length === 0 && !(from && leg === 1)
          return idle ? [] : [arrive(b, next, cargo)]
        })
      })
      .sort(bestFirst)
      .slice(0, MAX_BEGINNINGS)
    found.push(...beginnings.filter((b) => b.stops.at(-1)!.sell.length > 0))
  }

  return found
    .sort(bestFirst)
    .slice(0, limit)
    .map(({ gain, stops }, i) => {
      const disputed = stops.flatMap(({ city, sell, buy }) =>
        [...sell, ...buy].filter((t) => priceOf(city, t.item)!.conflict).map((t) => `Price for ${t.item} in ${city} has conflicting readings`),
      )
      return {
        rank: i + 1,
        net_gain: gain,
        gain_per_capacity: Math.round((gain / capacity) * 100) / 100,
        stops,
        warnings: [...new Set(disputed)],
      }
    })
}

/**
 * The best routes for a query of GET /routes, and how many sailings they were searched for, or the error the server
 * would answer. The fake has no time limit: it searches every sailing asked for.
 */
export function findRoutes(prices: Price[], params: URLSearchParams): { status: 200; routes: Route[]; searchedLegs: number } | Refusal {
  const request = readRequest(params)
  return 'status' in request ? request : { status: 200, routes: search(prices, request), searchedLegs: request.legs }
}
