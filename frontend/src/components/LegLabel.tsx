import type { ReactNode } from 'react'
import { isEmpty, type Sailing } from '../lib/analyzerView'
import styles from './LegLabel.module.scss'
import { Coins, Units, UnitsAtPrice } from './QuantityAndPrice'

/** The number of a sailing, in a circle. A screen reader hears the sailings from the list under the map. */
export function LegNumber({ leg }: { leg: number }) {
  return (
    <span className={styles.number} aria-hidden>
      {leg}
    </span>
  )
}

function Good({ item, children }: { item: string; children: ReactNode }) {
  return (
    <li className={styles.good}>
      <span className={styles.name}>{item}</span> <span className={styles.sum}>{children}</span>
    </li>
  )
}

/** What a sailing carries: the goods to buy for it, in the order the hold is filled, and then those already on board. */
export function LegLabel({ leg, sailing }: { leg: number; sailing: Sailing }) {
  const { bought, onBoard } = sailing
  return (
    <div className={styles.label}>
      <LegNumber leg={leg} />
      <div className={styles.cargo}>
        {isEmpty(sailing) && <p className={styles.empty}>Sailing empty</p>}
        {bought.length > 0 && (
          <ul className={styles.goods} aria-label="To buy">
            {bought.map(({ item, quantity, price }) => (
              <Good key={item} item={item}>
                <UnitsAtPrice quantity={quantity}>
                  <Coins amount={price} />
                </UnitsAtPrice>
              </Good>
            ))}
          </ul>
        )}
        {onBoard.length > 0 && (
          <ul className={styles.goods} aria-label="Already on board" data-on-board>
            {onBoard.map(({ item, quantity }) => (
              <Good key={item} item={item}>
                <Units quantity={quantity} />
              </Good>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
