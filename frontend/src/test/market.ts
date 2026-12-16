import type { FakeBackend } from '../fake/backend'
import type { City, Item } from '../api/types'

/** Prices by city and good, each with its stock: null when no stock was read, 0 when sold out. */
export type Market = Partial<Record<City, Partial<Record<Item, [price: number, stock: number | null]>>>>

/** Makes these the alliance's only prices this cycle. Every one was read from the first seeded upload. */
export function setMarket(backend: FakeBackend, market: Market) {
  const [upload] = backend.state.observations
  const sample = upload!.readings[0]!
  const field = <T>(value: T) => ({ value, raw: String(value), confidence: 0.9, engine: 'test' })
  const readings = Object.entries(market).flatMap(([city, goods]) =>
    Object.entries(goods).map(([item, [price, stock]]) => ({ city, item, price, stock })),
  )
  upload!.cities = Object.keys(market) as City[]
  upload!.readings = readings.map(({ city, item, price, stock }, i) => ({
    ...structuredClone(sample),
    id: `r_${String(i + 1).padStart(3, '0')}`,
    city: field(city as City),
    item: field(item as Item),
    price: field(price),
    price_pct: field(100),
    stock: stock === null ? null : field(stock),
    warnings: [],
  }))
  backend.state.observations = [upload!]
}
