import type { City, Item } from '../api/types'
// The shared game data, bundled at build time (the server reads the same file).
import rules from '../../../rules/rules.json'

const WEIGHTS = new Map<string, number | null>(rules.items.map((i) => [i.name, i.weight]))

/** Every city, A–Z. */
export const CITIES = [...rules.cities].sort() as City[]

/** Every good, A–Z. */
export const ITEMS = [...WEIGHTS.keys()].sort() as Item[]

export const isCity = (name: string | null): name is City => name != null && (CITIES as string[]).includes(name)
export const isItem = (name: string | null): name is Item => name != null && WEIGHTS.has(name)

/** Weight of one unit of a good; null while it isn't known. */
export function unitWeight(item: Item): number | null {
  return WEIGHTS.get(item) ?? null
}

/** Total weight of a stock: units × unit weight. */
export function stockWeight(item: Item, stock: number | null | undefined): number | null {
  const weight = unitWeight(item)
  return stock == null || weight == null ? null : stock * weight
}
