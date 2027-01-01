import type { City, Item, Language } from '../api/types'
// The shared game data, bundled at build time (the server reads the same file).
import rules from '../../../rules/rules.json'

const WEIGHTS = new Map<string, number | null>(rules.items.map((i) => [i.name, i.weight]))
const BASE_PRICES = new Map<string, number | null>(rules.items.map((i) => [i.name, i.base_price]))

const LANGUAGE_NAMES = new Map<string, string>(rules.languages.map((l) => [l.code, l.name]))

/** Every city, A–Z. */
export const CITIES = [...rules.cities].sort() as City[]

/** Every good, A–Z. */
export const ITEMS = [...WEIGHTS.keys()].sort() as Item[]

export const isCity = (name: string | null): name is City => name != null && (CITIES as string[]).includes(name)
export const isItem = (name: string | null): name is Item => name != null && WEIGHTS.has(name)

/** The English name of a language the game can be read in. */
export const languageName = (code: Language): string => LANGUAGE_NAMES.get(code) ?? code

/** Weight of one unit of a good; null while it isn't known. */
export function unitWeight(item: Item): number | null {
  return WEIGHTS.get(item) ?? null
}

/** Total weight of a stock: units × unit weight. */
export function stockWeight(item: Item, stock: number | null | undefined): number | null {
  const weight = unitWeight(item)
  return stock == null || weight == null ? null : stock * weight
}

/**
 * The percentage of the base price the game shows for a price, as far as known.
 * The server also accepts the other one beside an exact half. Null for a name
 * that isn't a good, or a good whose base price isn't known.
 */
export function percentOf(item: string, price: number): number | null {
  const base = BASE_PRICES.get(item)
  // The game rounds most exact halves up, but 812 of 800 (101.5 %) down. Dividing first
  // gives the same: 812 / 800 * 100 is 101.49999999999999, and 876 / 800 * 100 is 109.5.
  return base ? Math.round((price / base) * 100) : null
}
