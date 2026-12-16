import { useId } from 'react'
import type { City, Item, Price, Route, RouteStop, Trade } from '../api/types'
import { formatNumber } from '../lib/format'
import { findPrice } from '../lib/useOpenPrice'
import styles from './RouteCard.module.scss'
import { Warning } from './Warning'

interface TradesProps {
  action: string
  city: City
  trades: Trade[]
  prices: Price[]
  onOpen: (price: { city: City; item: Item }) => void
}

/** What to sell or to buy at a stop. Every price opens its source. */
function Trades({ action, city, trades, prices, onOpen }: TradesProps) {
  const id = useId()
  if (trades.length === 0) return null
  return (
    <div>
      <span id={id} className={styles.action}>
        {action}
      </span>
      <ul className={styles.goods} aria-labelledby={id}>
        {trades.map(({ item, quantity, price, amount }) => (
          <li key={item} className={styles.trade}>
            <span className={styles.good}>{item}</span>{' '}
            <span className={styles.sum}>
              {formatNumber(quantity)} ×{' '}
              {/* A price may be gone by now: the prices were loaded on their own. */}
              {findPrice(prices, { city, item }) ? (
                <button
                  type="button"
                  className={styles.price}
                  aria-label={`${formatNumber(price)}, source of ${item} in ${city}`}
                  onClick={() => onOpen({ city, item })}
                >
                  {formatNumber(price)}
                </button>
              ) : (
                formatNumber(price)
              )}{' '}
              = <span className={styles.amount}>{formatNumber(amount)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Stop({ stop: { city, sell, buy }, ...rest }: { stop: RouteStop } & Pick<TradesProps, 'prices' | 'onOpen'>) {
  return (
    <li className={styles.stop}>
      <h3 className={styles.city}>{city}</h3>
      {sell.length + buy.length === 0 && <p className={styles.idle}>Nothing to trade here, sail on</p>}
      <Trades action="Sell" city={city} trades={sell} {...rest} />
      <Trades action={sell.length > 0 ? 'then buy' : 'Buy'} city={city} trades={buy} {...rest} />
    </li>
  )
}

/** One route: what it gains, and what to sell and buy at each stop. */
export function RouteCard({ route, ...rest }: { route: Route } & Pick<TradesProps, 'prices' | 'onOpen'>) {
  const titleId = useId()
  const { rank, net_gain, gain_per_capacity, stops, warnings } = route
  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <header className={styles.head}>
        <h2 id={titleId} className={styles.title}>
          <span className={styles.rank}>{rank}.</span> {stops.map((s) => s.city).join(' → ')}
        </h2>
        <dl className={styles.gains}>
          <div>
            <dt className={styles.label}>Net gain</dt>
            <dd className={styles.gain}>{formatNumber(net_gain)}</dd>
          </div>
          {gain_per_capacity != null && (
            <div>
              <dt className={styles.label}>Per capacity</dt>
              <dd className={styles.gain}>{gain_per_capacity.toFixed(2)}</dd>
            </div>
          )}
        </dl>
      </header>
      <ol className={styles.stops}>
        {stops.map((stop, i) => (
          <Stop key={i} stop={stop} {...rest} />
        ))}
      </ol>
      {warnings.map((warning) => (
        <Warning key={warning}>{warning}</Warning>
      ))}
    </article>
  )
}
