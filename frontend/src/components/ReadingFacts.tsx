import type { Reading } from '../api/types'
import { formatNumber } from '../lib/format'
import { ConfidenceMeter } from './ConfidenceMeter'
import styles from './ReadingFacts.module.scss'

type Field = 'city' | 'item' | 'price' | 'price_pct' | 'stock'

const FIELDS: { key: Field; label: string }[] = [
  { key: 'city', label: 'City' },
  { key: 'item', label: 'Good' },
  { key: 'price', label: 'Price' },
  { key: 'price_pct', label: 'Percent' },
  { key: 'stock', label: 'Stock' },
]

function show(key: Field, value: string | number | null | undefined): string {
  if (value == null) return '—'
  if (key === 'stock' && value === 0) return 'Sold out'
  if (key === 'price_pct') return `${value}%`
  return typeof value === 'number' ? formatNumber(value) : value
}

/** Every field of a reading: the value, the text the OCR read it from, how sure it was, and which engine read it. */
export function ReadingFacts({ reading, highlight }: { reading: Reading; highlight: Field[] }) {
  return (
    <div className={styles.scroll}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Field</th>
            <th>Value</th>
            <th>Read as</th>
            <th>Confidence</th>
            <th>Engine</th>
          </tr>
        </thead>
        <tbody>
          {FIELDS.map(({ key, label }) => {
            const field = reading[key]
            const soldOutByColour = key === 'stock' && field?.value === 0 && field.raw == null
            return (
              <tr key={key} className={highlight.includes(key) ? styles.highlight : undefined}>
                <td className={styles.field}>{label}</td>
                <td className={styles.value}>{show(key, field?.value)}</td>
                <td>
                  {field?.raw != null ? (
                    <code className={styles.raw}>{field.raw.trim()}</code>
                  ) : (
                    <span className={styles.missing}>{soldOutByColour ? 'by colour' : field ? 'added by hand' : 'not on screen'}</span>
                  )}
                </td>
                <td>
                  <ConfidenceMeter value={field?.confidence ?? null} />
                </td>
                <td className={styles.engine}>{field?.engine ?? ''}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export type { Field as ReadingField }
