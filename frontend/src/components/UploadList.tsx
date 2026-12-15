import type { ObservationSummary } from '../api/types'
import { Button } from './Button'
import styles from './UploadList.module.scss'
import { UploadRow, type OnUploadChange } from './UploadRow'

/** Uploads, one row each. `message` is said in place of rows, or below them, and `onRetry` adds a button to try again. */
export function UploadList({
  uploads,
  message,
  onRetry,
  onChange,
}: {
  uploads: ObservationSummary[]
  message?: string | null
  onRetry?: () => void
  onChange?: OnUploadChange
}) {
  return (
    <>
      {uploads.length > 0 && (
        <ul className={styles.list}>
          {uploads.map((upload) => (
            <UploadRow key={upload.id} upload={upload} onChange={onChange} />
          ))}
        </ul>
      )}
      {message && (
        <div className={styles.message}>
          <p>{message}</p>
          {onRetry && <Button onClick={onRetry}>Try again</Button>}
        </div>
      )}
    </>
  )
}
