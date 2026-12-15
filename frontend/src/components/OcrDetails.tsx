import type { Observation } from '../api/types'
import { readingTitle } from '../lib/readings'
import { READING_FIELDS } from './ReadingFacts'
import styles from './OcrDetails.module.scss'

/** How the upload was read: how long it took, and the OCR engine of each field. Collapsed at first. */
export function OcrDetails({ upload: { processing_ms, readings } }: { upload: Observation }) {
  return (
    <details className={styles.details}>
      <summary className={styles.summary}>Details</summary>
      <div className={styles.content}>
        <p>{processing_ms == null ? 'How long it took to read is not known.' : `Read in ${(processing_ms / 1000).toFixed(1)} s`}</p>
        {readings.length > 0 && (
          <div className={styles.scroll}>
            <table className={styles.table}>
              <caption className={styles.caption}>OCR engine of each field</caption>
              <thead>
                <tr>
                  <th>Reading</th>
                  {READING_FIELDS.map(({ key, label }) => (
                    <th key={key}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {readings.map((reading) => (
                  <tr key={reading.id}>
                    <td className={styles.reading}>{readingTitle(reading)}</td>
                    {READING_FIELDS.map(({ key }) => (
                      <td key={key}>{reading[key]?.engine ?? '—'}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </details>
  )
}
