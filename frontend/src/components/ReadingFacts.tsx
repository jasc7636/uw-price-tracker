import type { Reading } from '../api/types'
import { formatNumber } from '../lib/format'
import { isAddedByHand, READING_FIELDS, type ReadingField } from '../lib/readings'
import { ConfidenceMeter } from './ConfidenceMeter'
import styles from './ReadingFacts.module.scss'

/** A value of a reading in words. */
export function showValue(key: ReadingField, value: string | number | null | undefined): string {
  if (value == null) return key === 'stock' ? 'Unknown' : '—'
  if (key === 'stock' && value === 0) return 'Sold out'
  if (key === 'price_pct') return `${value}%`
  return typeof value === 'number' ? formatNumber(value) : value
}

/** Where a value is from that has no OCR text. */
function originWithoutText(reading: Reading, key: ReadingField): string {
  const value = reading[key]?.value
  if (value == null) return 'nothing read'
  // The worker tells by the colour that a good is sold out. A correction to 0 looks the same.
  if (key === 'stock' && value === 0 && !isAddedByHand(reading)) return reading.edited_by ? 'by colour or by hand' : 'by colour'
  return 'set by hand'
}

/** The text the OCR read a field from, or where its value is from without one. */
export function ReadAs({ reading, field }: { reading: Reading; field: ReadingField }) {
  const raw = reading[field]?.raw
  return raw != null ? (
    <code className={styles.raw}>{raw.trim()}</code>
  ) : (
    <span className={styles.missing}>{originWithoutText(reading, field)}</span>
  )
}

/** Every field of a reading: the value, the text the OCR read it from, how sure it was, and with `engines` which engine read it. */
export function ReadingFacts({ reading, highlight = [], engines = false }: { reading: Reading; highlight?: ReadingField[]; engines?: boolean }) {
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
                <td className={styles.value}>{showValue(key, field?.value)}</td>
                <td>
                  <ReadAs reading={reading} field={key} />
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
