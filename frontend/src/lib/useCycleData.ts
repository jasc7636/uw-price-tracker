import { useCallback, useEffect, useRef, useState } from 'react'
import { useAccess } from '../access/AccessProvider'
import { onUploadFinished } from '../uploads/uploadEvents'
import type { AsyncState } from './useAsync'
import { useNow } from './useNow'

/** Data older than this is reloaded when the user comes back to the tab. */
const STALE_MS = 60_000
/** Waited after the reset, so that the server has passed it too when this device's clock is slightly ahead. */
export const RESET_MARGIN_MS = 1_000
/** Waited before trying again after a failed reload, or when, by this device's clock, the data was out of date as it arrived. */
export const RETRY_MS = 30_000

/**
 * Loads data of the current price cycle and keeps it fresh: it is loaded again
 * when the cycle ends (`validUntil`), when an upload of the alliance finished,
 * and when the tab becomes visible with data older than a minute. The old data
 * stays until the new data is there. When a reload fails, it is tried again, and
 * the old data stays for as long as it is valid. The component renders at least once a minute.
 *
 * `load` must keep its identity for as long as it loads the same data. `reload`
 * loads it now, keeps the old data meanwhile, and tells whether that worked.
 */
export function useCycleData<T>(
  load: () => Promise<T>,
  validUntil: (value: T) => string,
): { data: AsyncState<T>; tryAgain: () => void; reload: () => Promise<boolean> } {
  const allianceId = useAccess().alliance?.allianceId
  const now = useNow()
  const [data, setData] = useState<AsyncState<T>>({ status: 'loading' })
  /** When the newest request failed; null when it didn't. */
  const [failedAt, setFailedAt] = useState<number | null>(null)
  const request = useRef(0)
  /** When the newest request was sent; 0 when it failed. */
  const askedAt = useRef(0)
  const endOf = useRef(validUntil)
  endOf.current = validUntil

  const reload = useCallback(() => {
    const id = ++request.current
    askedAt.current = Date.now()
    return load().then(
      (value) => {
        if (id !== request.current) return true
        setFailedAt(null)
        setData({ status: 'done', value })
        return true
      },
      (error: Error) => {
        if (id !== request.current) return false
        askedAt.current = 0
        setFailedAt(Date.now())
        setData((old) => (old.status === 'done' && Date.parse(endOf.current(old.value)) > Date.now() ? old : { status: 'error', error }))
        return false
      },
    )
  }, [load])

  useEffect(() => {
    setData({ status: 'loading' })
    reload()
    return () => {
      request.current++
    }
  }, [reload])

  // Set again every minute: a timer stands still while the device sleeps.
  useEffect(() => {
    if (data.status === 'loading') return
    const left = data.status === 'done' ? Date.parse(endOf.current(data.value)) + RESET_MARGIN_MS - Date.now() : 0
    const timer = setTimeout(reload, failedAt === null && left > 0 ? left : RETRY_MS)
    return () => clearTimeout(timer)
  }, [data, failedAt, now, reload])

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && Date.now() - askedAt.current > STALE_MS) reload()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [reload])

  useEffect(() => (allianceId ? onUploadFinished(allianceId, reload) : undefined), [allianceId, reload])

  const tryAgain = useCallback(() => {
    setData({ status: 'loading' })
    reload()
  }, [reload])

  return { data, tryAgain, reload }
}
