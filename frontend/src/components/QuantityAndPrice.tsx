import type { ReactNode } from 'react'
import { formatNumber } from '../lib/format'
import { Icon } from './Icon'
import styles from './QuantityAndPrice.module.scss'

/** A number of units, marked with a pile of crates. A screen reader says "120 units". */
export function Units({ quantity }: { quantity: number }) {
  return (
    <span className={styles.number}>
      <Icon name="crate" />
      {formatNumber(quantity)} <span className={styles.spoken}>{quantity === 1 ? 'unit' : 'units'}</span>
    </span>
  )
}

/** A price or a total, marked with a coin. */
export function Coins({ amount }: { amount: number }) {
  return (
    <span className={styles.number}>
      <Icon name="coin" />
      {formatNumber(amount)}
    </span>
  )
}

interface UnitsAtPriceProps {
  quantity: number
  /** What all units cost together. */
  total?: number
  /** The price of one unit, as `Coins`. */
  children: ReactNode
}

/** A quantity, the price of one unit and, if given, the total. A screen reader says "120 units at 412 each, 49,440". */
export function UnitsAtPrice({ quantity, total, children }: UnitsAtPriceProps) {
  return (
    <>
      <Units quantity={quantity} /> <span className={styles.spoken}>at</span> {children}{' '}
      <span className={styles.spoken}>{total == null ? 'each' : 'each,'}</span>
      {total != null && (
        <>
          {' '}
          <span aria-hidden>=</span>{' '}
          <span className={styles.total}>
            <Coins amount={total} />
          </span>
        </>
      )}
    </>
  )
}
