import type { Alliance } from '../api/types'
import { formatClock, formatCountdown } from '../lib/format'
import styles from './CycleBar.module.scss'
import { Icon } from './Icon'
import { Tooltip } from './Tooltip'

export function CycleBar({ validUntil, stats }: { validUntil: string; stats: Alliance['stats'] }) {
  return (
    <section className={styles.bar} aria-label="Current price cycle">
      <div className={styles.cycle}>
        <Icon name="clock" className={styles.clock} />
        <div>
          <div className={styles.label}>Prices valid until</div>
          <Tooltip content={`Prices reset for everyone at ${new Date(validUntil).toISOString().slice(11, 16)} UTC.`}>
            <div className={styles.until} tabIndex={0}>
              {formatClock(validUntil)}
            </div>
          </Tooltip>
          <div className={styles.countdown}>next reset in {formatCountdown(validUntil)}</div>
        </div>
      </div>
      <dl className={styles.stats}>
        <div className={styles.stat}>
          <dt className={styles.label}>Cities</dt>
          <dd className={styles.value}>{stats.cities_with_prices}</dd>
        </div>
        <div className={styles.stat}>
          <dt className={styles.label}>Prices</dt>
          <dd className={styles.value}>{stats.prices}</dd>
        </div>
        <div className={`${styles.stat} ${stats.conflicts ? styles.conflict : ''}`}>
          <dt className={styles.label}>Disputed</dt>
          <dd className={styles.value}>{stats.conflicts}</dd>
        </div>
        <div className={styles.stat}>
          <dt className={styles.label}>Reading now</dt>
          <dd className={styles.value}>
            {stats.observations_processing}
            {stats.observations_processing > 0 && <Icon name="spinner" className={styles.spin} />}
          </dd>
        </div>
      </dl>
    </section>
  )
}
