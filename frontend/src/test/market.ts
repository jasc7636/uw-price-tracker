import type { FakeBackend } from '../fake/backend'
import type { City, Item } from '../api/types'

/**
 * Prices by city and good, each with its stock: null when no stock was read, 0 when sold out. The % is 100 unless given.
 * A highest stock this cycle, if given, was read before the stock, so it becomes the max stock.
 */
export type Market = Partial<Record<City, Partial<Record<Item, [price: number, stock: number | null, pct?: number, highest?: number]>>>>

/** Makes these the alliance's only prices this cycle. Every one was read from the first seeded upload. */
export function setMarket(backend: FakeBackend, market: Market) {
  const [upload] = backend.state.observations
  const sample = upload!.readings[0]!
  const field = <T>(value: T) => ({ value, raw: String(value), confidence: 0.9, engine: 'test' })
  const readings = Object.entries(market).flatMap(([city, goods]) =>
    Object.entries(goods).flatMap(([item, [price, stock, pct = 100, highest]]) => [
      ...(highest === undefined ? [] : [{ city, item, price, stock: highest, pct }]),
      { city, item, price, stock, pct },
    ]),
  )
  upload!.cities = Object.keys(market) as City[]
  upload!.readings = readings.map(({ city, item, price, stock, pct }, i) => ({
    ...structuredClone(sample),
    id: `r_${String(i + 1).padStart(3, '0')}`,
    city: field(city as City),
    item: field(item as Item),
    price: field(price),
    price_pct: field(pct),
    stock: stock === null ? null : field(stock),
    warnings: [],
  }))
  backend.state.observations = [upload!]
}
