import type { Alliance } from '../api/types'
import { formatAgo, formatClock, formatCountdown } from '../lib/format'
import styles from './CycleBar.module.scss'
import { Icon } from './Icon'
import { Tooltip } from './Tooltip'

/** When the current prices end, and what the alliance has this cycle. With `detailed`, also its uploads. */
export function CycleBar({ validUntil, stats, detailed = false }: { validUntil: string; stats: Alliance['stats']; detailed?: boolean }) {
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
      <dl className={`${styles.stats} ${detailed ? styles.detailed : ''}`}>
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
        {detailed && (
          <>
            <div className={styles.stat}>
              <dt className={styles.label}>Uploads this cycle</dt>
              <dd className={styles.value}>{stats.observations}</dd>
            </div>
            <div className={styles.stat}>
              <dt className={styles.label}>Last upload</dt>
              <dd className={styles.value}>{stats.last_upload_at ? formatAgo(stats.last_upload_at) : 'None yet'}</dd>
            </div>
          </>
        )}
      </dl>
    </section>
  )
}
