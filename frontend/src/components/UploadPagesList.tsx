import { useSyncExternalStore } from 'react'
import { isPending } from '../uploads/myUploads'
import { useUploads } from '../uploads/UploadsProvider'
import type { UploadPages } from '../uploads/useUploadPages'
import { Button } from './Button'
import { UploadList } from './UploadList'
import styles from './UploadPagesList.module.scss'

/** A list of uploads that is loaded page by page. `empty` is said when it has none. */
export function UploadPagesList({ pages, empty }: { pages: UploadPages; empty: string }) {
  const { uploads, setUploads, step, hasMore, loadNext } = pages
  const { myUploads } = useUploads()

  // Only this device's uploads are followed until they are finished: a row of one of them shows what is known by now.
  const mine = useSyncExternalStore(myUploads.subscribe, myUploads.read).uploads
  const shown = uploads.map((upload) => (isPending(upload) && mine.find((m) => m.id === upload.id)) || upload)

  const none = uploads.length === 0
  const message = {
    loading: none ? 'Loading the uploads…' : null,
    failed: none ? 'The uploads could not be loaded.' : 'More uploads could not be loaded.',
    loaded: none ? empty : null,
  }[step]

  return (
    <>
      <UploadList
        uploads={shown}
        message={message}
        onRetry={step === 'failed' ? loadNext : undefined}
        onChange={(id, now) => setUploads((before) => before.flatMap((u) => (u.id !== id ? u : (now ?? []))))}
      />
      {step !== 'failed' && hasMore && (
        <Button className={styles.more} disabled={step === 'loading'} onClick={loadNext}>
          {step === 'loading' ? 'Loading…' : 'Load more'}
        </Button>
      )}
    </>
  )
}
