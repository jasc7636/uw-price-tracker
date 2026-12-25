import { useId } from 'react'
import type { City, Item, Price, Route, RouteStop, Trade } from '../api/types'
import { findPrice } from '../lib/useOpenPrice'
import { Button } from './Button'
import { Coins, UnitsAtPrice } from './QuantityAndPrice'
import styles from './RouteCard.module.scss'
import { RouteGains, RouteName } from './RouteSummary'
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
              <UnitsAtPrice quantity={quantity} total={amount}>
                {/* A price may be gone by now: the prices were loaded on their own. */}
                {findPrice(prices, { city, item }) ? (
                  // Named by the price alone, so that a screen reader reads the line as one sentence.
                  <button type="button" className={styles.price} title={`Source of ${item} in ${city}`} onClick={() => onOpen({ city, item })}>
                    <Coins amount={price} />
                  </button>
                ) : (
                  <Coins amount={price} />
                )}
              </UnitsAtPrice>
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

interface RouteCardProps extends Pick<TradesProps, 'prices' | 'onOpen'> {
  route: Route
  /** `button` is what was clicked. */
  onShowOnMap: (route: Route, button: HTMLElement) => void
}

/** One route: what it gains, and what to sell and buy at each stop. */
export function RouteCard({ route, onShowOnMap, ...rest }: RouteCardProps) {
  const titleId = useId()
  const { stops, warnings } = route
  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <header className={styles.head}>
        <h2 id={titleId} className={styles.title}>
          <RouteName route={route} />
        </h2>
        <div className={styles.side}>
          <RouteGains route={route} perCapacity />
          <Button size="sm" icon="compass" aria-label="Show on map" title="Show on map" onClick={(event) => onShowOnMap(route, event.currentTarget)}>
            {/* A narrow card needs the room for the cities. */}
            <span className={styles.buttonLabel}>Show on map</span>
          </Button>
        </div>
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
