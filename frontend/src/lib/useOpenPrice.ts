import type { Price } from '../api/types'
import { useFollowed } from './useFollowed'

type PriceKey = Pick<Price, 'city' | 'item'>

export const findPrice = (prices: Price[], key: PriceKey | null) => prices.find((p) => p.city === key?.city && p.item === key.item) ?? null

/** The price whose source is open. It follows the price when the prices are loaded again. */
export const useOpenPrice = (prices: Price[]) => useFollowed(prices, findPrice)
