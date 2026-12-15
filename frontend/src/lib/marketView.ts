import { useEffect, useState } from 'react'
import { useSearchParams } from 'wouter'
import { FULL_RANGE, type PctRangeValue } from './format'
import { isCity, isItem } from './rules'
import { SORT_OPTIONS, sortOption, type Sort } from './sort'
import type { City, Item } from '../api/types'

/** What the market page shows of the prices, and in which order. */
export interface MarketView {
  query: string
  city: City | null
  item: Item | null
  range: PctRangeValue
  sort: Sort
}

const DEFAULT_SORT: Sort = { key: 'pct', dir: 'desc' }

function readRange(text: string | null): PctRangeValue {
  const [, low, high] = text?.match(/^(\d+)-(\d+)$/)?.map(Number) ?? []
  const valid = low != null && high != null && FULL_RANGE[0] <= low && low <= high && high <= FULL_RANGE[1]
  return valid ? [low, high] : FULL_RANGE
}

/** The view a query string describes. A missing value, or one that means nothing, is the default. */
function readView(params: URLSearchParams): MarketView {
  const city = params.get('city')
  const item = params.get('item')
  return {
    query: params.get('q') ?? '',
    city: isCity(city) ? city : null,
    item: isItem(item) ? item : null,
    range: readRange(params.get('pct')),
    sort: SORT_OPTIONS.find((o) => o.value === params.get('sort'))?.sort ?? DEFAULT_SORT,
  }
}

/** The query string of a view. Defaults are left out, so an unfiltered page has a plain address. */
function writeView({ query, city, item, range, sort }: MarketView): URLSearchParams {
  const params = new URLSearchParams()
  if (query) params.set('q', query)
  if (city) params.set('city', city)
  if (item) params.set('item', item)
  if (range[0] !== FULL_RANGE[0] || range[1] !== FULL_RANGE[1]) params.set('pct', range.join('-'))
  if (sort.key !== DEFAULT_SORT.key || sort.dir !== DEFAULT_SORT.dir) params.set('sort', sortOption(sort).value)
  return params
}

/** Safari refuses more than 100 address changes in a short time, which typing and dragging a slider would reach. */
const ADDRESS_DELAY_MS = 300

/** The market page's view, kept in the query string: it survives a reload and can be shared as a link. */
export function useMarketView(): [MarketView, (change: Partial<MarketView>) => void] {
  const [params, setParams] = useSearchParams()
  /** A changed view that isn't in the address yet. */
  const [pending, setPending] = useState<MarketView | null>(null)

  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => {
      // Replaces the history entry: Back leaves the page instead of undoing one letter of the search.
      setParams(writeView(pending), { replace: true })
      setPending(null)
    }, ADDRESS_DELAY_MS)
    return () => clearTimeout(timer)
  }, [pending, setParams])

  // A link to another view of this page wins over a change on its way.
  useEffect(() => setPending(null), [params])

  const change = (changed: Partial<MarketView>) => setPending((now) => ({ ...(now ?? readView(params)), ...changed }))
  return [pending ?? readView(params), change]
}
