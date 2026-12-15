import styles from './ConfidenceMeter.module.scss'

export function ConfidenceMeter({ value }: { value: number | null }) {
  if (value == null) return <span className={styles.none}>not read</span>
  const level = value >= 0.85 ? 'high' : value >= 0.5 ? 'mid' : 'low'
  return (
    <span className={`${styles.meter} ${styles[level]}`}>
      <span className={styles.track}>
        <span className={styles.fill} style={{ width: `${Math.round(value * 100)}%` }} />
      </span>
      <span className={styles.value}>{Math.round(value * 100)}%</span>
    </span>
  )
}
