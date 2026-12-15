import type { ObservationSummary } from '../api/types'
import { Icon } from './Icon'
import styles from './UploadFile.module.scss'

/** Names the file of an upload, with `detail` in small print below. */
export function UploadFile({ upload, detail }: { upload: Pick<ObservationSummary, 'kind' | 'file_name'>; detail: string }) {
  return (
    <span className={styles.file}>
      <Icon name={upload.kind === 'video' ? 'film' : 'image'} />
      <span className={styles.text}>
        <span className={styles.name}>{upload.file_name}</span>
        <span className={styles.detail}>{detail}</span>
      </span>
    </span>
  )
}
