import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ApiError } from '../api/client'
import { useApi } from '../api/context'
import type { Observation } from '../api/types'
import type { AsyncState } from '../lib/useAsync'
import { isPending } from './myUploads'
import { useUploads } from './UploadsProvider'

/** Whether an upload could not be loaded because the alliance doesn't have it. */
export const isMissing = (error: Error) => error instanceof ApiError && error.status === 404

/**
 * One upload with its readings. While it isn't finished and was made from this
 * device, it is loaded again whenever its status changes. What was loaded
 * stays until the new answer is there, also when that fails, unless the upload
 * was deleted. For another upload, the component starts afresh (by its key).
 */
export function useUpload(id: string): {
  upload: AsyncState<Observation>
  reload: () => void
  /** Takes the upload as it is after a change. */
  replace: (changed: Observation) => void
} {
  const api = useApi()
  const { myUploads } = useUploads()
  const [upload, setUpload] = useState<AsyncState<Observation>>({ status: 'loading' })
  const request = useRef(0)

  const reload = useCallback(() => {
    const current = ++request.current
    setUpload((old) => (old.status === 'done' ? old : { status: 'loading' }))
    api.getObservation(id).then(
      (value) => current === request.current && setUpload({ status: 'done', value }),
      (error: Error) =>
        current === request.current && setUpload((old) => (old.status === 'done' && !isMissing(error) ? old : { status: 'error', error })),
    )
  }, [api, id])

  const replace = useCallback((changed: Observation) => {
    // An answer still on its way is older.
    request.current++
    setUpload({ status: 'done', value: changed })
  }, [])

  useEffect(() => {
    reload()
    return () => {
      request.current++
    }
  }, [reload])

  const followed = useSyncExternalStore(myUploads.subscribe, myUploads.read).uploads.find((u) => u.id === id)?.status
  const behind = upload.status === 'done' && isPending(upload.value) && followed !== undefined && followed !== upload.value.status
  useEffect(() => {
    if (behind) reload()
  }, [behind, followed, reload])

  return { upload, reload, replace }
}
