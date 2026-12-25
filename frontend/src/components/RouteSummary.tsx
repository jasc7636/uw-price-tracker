import type { Route } from '../api/types'
import { formatNumber } from '../lib/format'
import { citiesOf } from '../lib/routeMap'
import styles from './RouteSummary.module.scss'

/** A route's rank and its cities, to put into a heading. */
export function RouteName({ route }: { route: Route }) {
  return (
    <>
      <span className={styles.rank}>{route.rank}.</span> {citiesOf(route).join(' → ')}
    </>
  )
}

/** What a route gains; with `perCapacity`, also for each unit of the ship's capacity. */
export function RouteGains({ route: { net_gain, gain_per_capacity }, perCapacity }: { route: Route; perCapacity?: boolean }) {
  return (
    <dl className={styles.gains}>
      <div>
        <dt className={styles.label}>Net gain</dt>
        <dd className={styles.gain}>{formatNumber(net_gain)}</dd>
      </div>
      {perCapacity && gain_per_capacity != null && (
        <div>
          <dt className={styles.label}>Per capacity</dt>
          <dd className={styles.gain}>{gain_per_capacity.toFixed(2)}</dd>
        </div>
      )}
    </dl>
  )
}
