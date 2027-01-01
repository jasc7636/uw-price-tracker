import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useAccess } from '../access/AccessProvider'
import { useApi } from '../api/context'
import type { UploadFilter } from '../api/types'
import { onUploadFinished } from '../uploads/uploadEvents'
import { useUploads } from '../uploads/UploadsProvider'
import { useUploadPages, type PageRequest } from '../uploads/useUploadPages'
import { UploadPagesList } from './UploadPagesList'

/**
 * The alliance's uploads that pass the filter, page by page. `filter` must keep
 * its identity for as long as it is the same. `empty` is said when there are none.
 */
export function AllianceUploads({ filter, empty }: { filter: UploadFilter; empty: string }) {
  const api = useApi()
  const pages = useUploadPages(useCallback((page: PageRequest) => api.listAllianceUploads(filter, page), [api, filter]))
  const { refresh } = pages
  const { queue } = useUploads()
  const allianceId = useAccess().alliance?.allianceId

  // An upload that was just added belongs in the list, and one that was finished may pass the filter only now.
  const added = useSyncExternalStore(queue.subscribe, queue.read).results.filter((r) => r.id && !r.duplicate).length
  const addedBefore = useRef(added)
  useEffect(() => {
    if (added > addedBefore.current) refresh()
    addedBefore.current = added
  }, [added, refresh])
  useEffect(() => (allianceId ? onUploadFinished(allianceId, refresh) : undefined), [allianceId, refresh])

  return <UploadPagesList pages={pages} empty={empty} />
}
