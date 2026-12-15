import type { Reading } from '../api/types'
import { formatNumber } from '../lib/format'
import { isAddedByHand } from '../lib/readings'
import { ConfidenceMeter } from './ConfidenceMeter'
import styles from './ReadingFacts.module.scss'

type Field = 'city' | 'item' | 'price' | 'price_pct' | 'stock'

/** The fields of a reading, in the order they are shown. */
export const READING_FIELDS: { key: Field; label: string }[] = [
  { key: 'city', label: 'City' },
  { key: 'item', label: 'Good' },
  { key: 'price', label: 'Price' },
  { key: 'price_pct', label: 'Percent' },
  { key: 'stock', label: 'Stock' },
]

function show(key: Field, value: string | number | null | undefined): string {
  if (value == null) return key === 'stock' ? 'Unknown' : '—'
  if (key === 'stock' && value === 0) return 'Sold out'
  if (key === 'price_pct') return `${value}%`
  return typeof value === 'number' ? formatNumber(value) : value
}

/** Where a value is from that has no OCR text. */
function originWithoutText(reading: Reading, key: Field): string {
  const value = reading[key]?.value
  if (value == null) return 'nothing read'
  // The worker tells by the colour that a good is sold out. A correction to 0 looks the same.
  if (key === 'stock' && value === 0 && !isAddedByHand(reading)) return reading.edited_by ? 'by colour or by hand' : 'by colour'
  return 'set by hand'
}

/** Every field of a reading: the value, the text the OCR read it from, how sure it was, and with `engines` which engine read it. */
export function ReadingFacts({ reading, highlight = [], engines = false }: { reading: Reading; highlight?: Field[]; engines?: boolean }) {
  return (
    <div className={styles.scroll}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Field</th>
            <th>Value</th>
            <th>Read as</th>
            <th>
              {/* A phone has no room for the word. */}
              <span className={styles.short} aria-hidden>
                Conf.
              </span>
              <span className={styles.long}>Confidence</span>
            </th>
            {engines && <th>Engine</th>}
          </tr>
        </thead>
        <tbody>
          {READING_FIELDS.map(({ key, label }) => {
            const field = reading[key]
            return (
              <tr key={key} className={highlight.includes(key) ? styles.highlight : undefined}>
                <td className={styles.field}>{label}</td>
                <td className={styles.value}>{show(key, field?.value)}</td>
                <td>
                  {field?.raw != null ? (
                    <code className={styles.raw}>{field.raw.trim()}</code>
                  ) : (
                    <span className={styles.missing}>{originWithoutText(reading, key)}</span>
                  )}
                </td>
                <td>
                  <ConfidenceMeter value={field?.confidence ?? null} />
                </td>
                {engines && <td className={styles.engine}>{field?.engine ?? ''}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export type { Field as ReadingField }
