import type { Reading } from '../api/types'
import { isAddedByHand } from '../lib/readings'
import { Badge } from './Badge'
import styles from './ReadingState.module.scss'
import { Warning } from './Warning'

const REASON: Record<string, string> = {
  city_unmatched: 'city not recognised',
  item_unmatched: 'good not recognised',
  no_price: 'no price read',
  implausible: 'implausible values',
}

/** Marks what someone else changed since the page was loaded. */
export const ChangedMeanwhile = () => (
  <Badge tone="accent" icon="info">
    Changed meanwhile
  </Badge>
)

/** Whether a reading counts, who changed it, and whether its card was cut off. `meanwhile`: someone changed it since the page was loaded. */
export function ReadingBadges({ reading, meanwhile = false }: { reading: Reading; meanwhile?: boolean }) {
  return (
    <div className={styles.badges}>
      {meanwhile && <ChangedMeanwhile />}
      {reading.status === 'current' && (
        <Badge tone="ok" icon="check">
          Agrees with the price
        </Badge>
      )}
      {reading.status === 'conflict' && (
        <Badge tone="conflict" icon="alert">
          Disagrees with the price
        </Badge>
      )}
      {reading.status === 'rejected' && <Badge tone="neutral">Rejected: {REASON[reading.reason ?? ''] ?? 'unknown'}</Badge>}
      {reading.status === 'expired' && <Badge tone="neutral">From an earlier cycle</Badge>}
      {isAddedByHand(reading) && <Badge tone="neutral">Added by hand</Badge>}
      {reading.edited_by && (
        <Badge tone="edited" icon="pencil">
          {/* Adding a reading counts as a change too. The API doesn't tell a correction from a confirmation. */}
          {isAddedByHand(reading) ? 'Last changed' : 'Checked'} by {reading.edited_by}
        </Badge>
      )}
      {reading.partial && (
        <Badge tone="warning" icon="alert">
          Card cut off
        </Badge>
      )}
    </div>
  )
}

/** What made the OCR doubt a reading. Nothing when it has no warnings. */
export function ReadingWarnings({ reading }: { reading: Reading }) {
  if (reading.warnings.length === 0) return null
  return (
    <ul className={styles.warnings}>
      {reading.warnings.map((w) => (
        <li key={w}>
          <Warning>{w}</Warning>
        </li>
      ))}
    </ul>
  )
}
