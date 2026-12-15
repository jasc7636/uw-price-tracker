import type { CSSProperties } from 'react'
import { PCT_CEIL as MAX, PCT_FLOOR as MIN, priceLevel } from '../lib/format'
import styles from './PctMeter.module.scss'

const at = (pct: number) => ((Math.min(MAX, Math.max(MIN, pct)) - MIN) / (MAX - MIN)) * 100

/** A good's price as a percentage of its base price, with a bar from 85 % to 110 %. */
export function PctMeter({ pct, compact, size = 'md' }: { pct: number; compact?: boolean; size?: 'md' | 'lg' | 'xl' }) {
  const from = Math.min(at(pct), at(100))
  const to = Math.max(at(pct), at(100))
  const fill: CSSProperties = { left: `${from}%`, width: `${to - from}%` }
  return (
    <span className={`${styles.meter} ${styles[priceLevel(pct)]} ${styles[size]} ${compact ? styles.compact : ''}`}>
      <span className={styles.value}>{pct}%</span>
      <span className={styles.track} aria-hidden>
        <span className={styles.fill} style={fill} />
        <span className={styles.base} style={{ left: `${at(100)}%` }} />
      </span>
    </span>
  )
}
