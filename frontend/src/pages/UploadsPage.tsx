import { useEffect, useSyncExternalStore } from 'react'
import { Button } from '../components/Button'
import { Page } from '../components/Page'
import { UploadArea } from '../components/UploadArea'
import { UploadProgress } from '../components/UploadProgress'
import { UploadRow } from '../components/UploadRow'
import { useUploads } from '../uploads/UploadsProvider'
import styles from './UploadsPage.module.scss'

export function UploadsPage() {
  return (
    <Page title="Uploads" subtitle="Upload screenshots and screen recordings, and follow them until their prices are in.">
      <UploadArea />
      <UploadProgress />
      <MyUploads />
    </Page>
  )
}

/** The uploads made from this device. */
function MyUploads() {
  const { myUploads } = useUploads()
  const { status, uploads } = useSyncExternalStore(myUploads.subscribe, myUploads.read)
  useEffect(() => myUploads.reload(), [myUploads])

  return (
    <section className={styles.panel} aria-labelledby="my-uploads">
      <h2 id="my-uploads" className={styles.heading}>
        My uploads
      </h2>
      {status === 'loading' && <p className={styles.state}>Loading your uploads…</p>}
      {status === 'error' && (
        <div className={styles.state}>
          <p>Your uploads could not be loaded.</p>
          <Button onClick={myUploads.reload}>Try again</Button>
        </div>
      )}
      {status === 'done' && uploads.length === 0 && <p className={styles.state}>No uploads from this device yet.</p>}
      {uploads.length > 0 && (
        <ul className={styles.list}>
          {uploads.map((upload) => (
            <UploadRow key={upload.id} upload={upload} />
          ))}
        </ul>
      )}
    </section>
  )
}
