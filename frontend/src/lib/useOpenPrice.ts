import { useEffect, useState } from 'react'
import type { Price } from '../api/types'

type PriceKey = Pick<Price, 'city' | 'item'>

export const findPrice = (prices: Price[], key: PriceKey | null) => prices.find((p) => p.city === key?.city && p.item === key.item) ?? null

/**
 * The price whose source is open. It follows the price when the prices are
 * loaded again, and closes when the price is gone, so that a later one doesn't
 * open it again.
 */
export function useOpenPrice(prices: Price[]): [Price | null, (opened: PriceKey | null) => void] {
  const [opened, setOpened] = useState<PriceKey | null>(null)
  const openPrice = findPrice(prices, opened)
  useEffect(() => {
    if (!openPrice) setOpened(null)
  }, [openPrice])
  return [openPrice, setOpened]
}
