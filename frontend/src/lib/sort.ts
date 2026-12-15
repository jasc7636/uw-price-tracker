import type { Price } from '../api/types'

export type SortKey = 'item' | 'city' | 'pct'
export type SortDir = 'asc' | 'desc'
export type Sort = { key: SortKey; dir: SortDir }

const byText = (a: string, b: string) => a.localeCompare(b)

const COMPARE: Record<SortKey, (a: Price, b: Price) => number> = {
  item: (a, b) => byText(a.item, b.item) || byText(a.city, b.city),
  city: (a, b) => byText(a.city, b.city) || byText(a.item, b.item),
  pct: (a, b) => a.price_pct - b.price_pct || byText(a.item, b.item) || byText(a.city, b.city),
}

export function sortPrices(prices: Price[], { key, dir }: Sort): Price[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...prices].sort((a, b) => sign * COMPARE[key](a, b))
}

/** Clicking a column: the same column flips direction; a new one starts ascending. */
export function nextSort(current: Sort, key: SortKey): Sort {
  return current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }
}

/** The choices of the sort menu on narrow screens, where there are no column headers. */
export const SORT_OPTIONS: { value: string; label: string; sort: Sort }[] = [
  { value: 'pct-asc', label: 'Price % — cheapest first', sort: { key: 'pct', dir: 'asc' } },
  { value: 'pct-desc', label: 'Price % — dearest first', sort: { key: 'pct', dir: 'desc' } },
  { value: 'city-asc', label: 'City A–Z', sort: { key: 'city', dir: 'asc' } },
  { value: 'city-desc', label: 'City Z–A', sort: { key: 'city', dir: 'desc' } },
  { value: 'item-asc', label: 'Good A–Z', sort: { key: 'item', dir: 'asc' } },
  { value: 'item-desc', label: 'Good Z–A', sort: { key: 'item', dir: 'desc' } },
]

export const sortOption = ({ key, dir }: Sort) => SORT_OPTIONS.find((o) => o.sort.key === key && o.sort.dir === dir)!
