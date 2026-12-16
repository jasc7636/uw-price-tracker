import type { City, Item } from '../api/types'
import { isCity, isItem } from './rules'

/** A good on board, as it is typed: empty while it isn't chosen, or its quantity isn't known. */
export interface GoodOnBoard {
  item: Item | ''
  quantity: string
}

/** What the analyzer remembers of the user's ship, as it was typed. Empty: not known. */
export interface Ship {
  capacity: string
  /** Where the user was last. */
  from: City | ''
  goods: GoodOnBoard[]
}

export const NO_SHIP: Ship = { capacity: '', from: '', goods: [] }

const SHIP_KEY = 'uw.ship'

export const isDigits = (value: unknown): value is string => typeof value === 'string' && /^\d+$/.test(value)

/** The ship this device remembers. What can't be read is as good as missing. */
export function readShip(): Ship {
  let stored: Partial<Record<keyof Ship, unknown>> | null = null
  try {
    stored = JSON.parse(localStorage.getItem(SHIP_KEY) ?? 'null')
  } catch {
    // Not ours, or damaged.
  }
  const { capacity, from, goods } = stored ?? {}
  return {
    capacity: isDigits(capacity) ? capacity : '',
    from: isCity(from as string) ? (from as City) : '',
    goods: Array.isArray(goods) ? goods.filter((g) => isItem(g?.item) && isDigits(g.quantity)) : [],
  }
}

/** The goods that have both a name and a quantity. */
const complete = (goods: GoodOnBoard[]) => goods.filter((g) => g.item && g.quantity)

/** Remembers what changed of the ship. Incomplete goods are left out. */
export function rememberShip(changed: Partial<Ship>) {
  const ship = { ...readShip(), ...changed }
  localStorage.setItem(SHIP_KEY, JSON.stringify({ ...ship, goods: complete(ship.goods) }))
}

/** Whether remembering other goods in place of these loses none: they are the remembered ones, or there are none. */
export function areRemembered(goods: GoodOnBoard[]): boolean {
  const text = (list: GoodOnBoard[]) => complete(list).map((g) => `${g.item}:${g.quantity}`).join()
  const own = readShip().goods
  return own.length === 0 || text(own) === text(goods)
}
