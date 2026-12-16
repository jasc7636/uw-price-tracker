import { useSearchParams } from 'wouter'
import type { City, Item, Price } from '../api/types'
import { priceLevel, type PriceLevel } from './format'
import { isItem } from './rules'
import { sortPrices } from './sort'

/** The good the map shows; null: in each city the cheapest one. Kept in the query string, so a link shows the same map. */
export function useMapItem(): [Item | null, (item: Item | null) => void] {
  const [params, setParams] = useSearchParams()
  const item = params.get('item')
  // Back leaves the page instead of undoing one choice.
  return [isItem(item) ? item : null, (item) => setParams(item ? { item } : {}, { replace: true })]
}

/** How a city is marked on the map. */
export interface CityMark {
  city: City
  /** The level of the price shown. `none`: there is no price. `unknown`: there are prices, but nothing is known to be in stock. */
  level: PriceLevel | 'none' | 'unknown'
  /** The % of the price shown; null when there is none. */
  pct: number | null
  /** The same in words, for those who don't see the colour. */
  text: string
  /** Some price of the city is disputed, not necessarily the one shown. */
  disputed: boolean
}

const LEVEL_TEXT: Record<PriceLevel, string> = { buy: 'cheap', neutral: 'in between', sell: 'dear' }

export const cheapestFirst = (prices: Price[]) => sortPrices(prices, { key: 'pct', dir: 'asc' })

/** Marks a city by a good's price, or by its cheapest good that can be bought. `prices` are those of the city. */
export function markCity(city: City, prices: Price[], item: Item | null): CityMark {
  const disputed = prices.some((p) => p.conflict)
  const shown = item ? prices.find((p) => p.item === item) : cheapestFirst(prices).find((p) => (p.current_stock ?? 0) > 0)
  if (shown) {
    const level = priceLevel(shown.price_pct)
    return { city, level, pct: shown.price_pct, text: `${shown.item} ${shown.price_pct}%, ${LEVEL_TEXT[level]}`, disputed }
  }
  if (prices.length === 0) return { city, level: 'none', pct: null, text: 'no prices yet', disputed }
  if (item) return { city, level: 'none', pct: null, text: `no price for ${item}`, disputed }
  return { city, level: 'unknown', pct: null, text: 'nothing known to be in stock', disputed }
}
