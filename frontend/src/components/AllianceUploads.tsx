import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useAccess } from '../access/AccessProvider'
import { MAX_PAGE } from '../api/client'
import { useApi } from '../api/context'
import type { ObservationSummary, UploadFilter } from '../api/types'
import { isPending } from '../uploads/myUploads'
import { onUploadFinished } from '../uploads/uploadEvents'
import { useUploads } from '../uploads/UploadsProvider'
import styles from './AllianceUploads.module.scss'
import { Button } from './Button'
import { UploadList } from './UploadList'

/** The server's page size when none is asked for. */
const DEFAULT_PAGE = 50

/** The uploads that pass the filter, as far as they were loaded. */
function useUploadPages(filter: UploadFilter) {
  const api = useApi()
  const [uploads, setUploads] = useState<ObservationSummary[]>([])
  /** Where the next page starts; null after the last one, and before the first one was loaded. */
  const [cursor, setCursor] = useState<string | null>(null)
  const [step, setStep] = useState<'loading' | 'failed' | 'loaded'>('loading')
  const request = useRef(0)
  const count = useRef(0)
  count.current = uploads.length

  /** Loads a page. Only the newest request counts. */
  const load = useCallback(
    async (page: { cursor?: string | null; limit?: number }, onFailed: () => void) => {
      const id = ++request.current
      try {
        const { observations, next_cursor } = await api.listAllianceUploads(filter, page)
        if (id !== request.current) return
        setUploads((before) => (page.cursor ? [...before, ...observations] : observations))
        setCursor(next_cursor ?? null)
        setStep('loaded')
      } catch {
        if (id === request.current) onFailed()
      }
    },
    [api, filter],
  )

  /** Loads the first page, or the one at the cursor. */
  const loadPage = useCallback(
    (from: string | null) => {
      setStep('loading')
      void load({ cursor: from }, () => setStep('failed'))
    },
    [load],
  )

  /** Loads what is shown again. The rows stay meanwhile, and also when that fails. */
  const refresh = useCallback(() => {
    const limit = Math.min(Math.max(count.current, DEFAULT_PAGE), MAX_PAGE)
    void load({ limit }, () => setStep(count.current > 0 ? 'loaded' : 'failed'))
  }, [load])

  useEffect(() => {
    setUploads([])
    setCursor(null)
    loadPage(null)
    return () => {
      request.current++
    }
  }, [loadPage])

  return { uploads, setUploads, step, hasMore: cursor !== null, loadNext: () => loadPage(cursor), refresh }
}

/**
 * The alliance's uploads that pass the filter, page by page. `filter` must keep
 * its identity for as long as it is the same. `empty` is said when there are none.
 */
export function AllianceUploads({ filter, empty }: { filter: UploadFilter; empty: string }) {
  const { uploads, setUploads, step, hasMore, loadNext, refresh } = useUploadPages(filter)
  const { myUploads, queue } = useUploads()
  const allianceId = useAccess().alliance?.allianceId

  // An upload that was just added belongs in the list, and one that was finished may pass the filter only now.
  const added = useSyncExternalStore(queue.subscribe, queue.read).results.filter((r) => r.id && !r.duplicate).length
  const addedBefore = useRef(added)
  useEffect(() => {
    if (added > addedBefore.current) refresh()
    addedBefore.current = added
  }, [added, refresh])
  useEffect(() => (allianceId ? onUploadFinished(allianceId, refresh) : undefined), [allianceId, refresh])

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
