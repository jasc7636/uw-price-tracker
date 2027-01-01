import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { MAX_PAGE, type Api } from '../api/client'
import type { ObservationList, ObservationSummary } from '../api/types'

/** The server's page size when none is asked for. */
const DEFAULT_PAGE = 50

/** What a page is asked for with: see listAllianceUploads(). */
export type PageRequest = NonNullable<Parameters<Api['listAllianceUploads']>[1]>

/** A list of uploads, as far as it was loaded. */
export interface UploadPages {
  uploads: ObservationSummary[]
  setUploads: Dispatch<SetStateAction<ObservationSummary[]>>
  step: 'loading' | 'failed' | 'loaded'
  hasMore: boolean
  loadNext: () => void
  /** Loads what is shown again. What was there stays meanwhile, and also when that fails. */
  refresh: () => void
}

/** Loads a list of uploads page by page. `request` must keep its identity for as long as it loads the same list. */
export function useUploadPages(request: (page: PageRequest) => Promise<ObservationList>): UploadPages {
  const [uploads, setUploads] = useState<ObservationSummary[]>([])
  /** Where the next page starts; null after the last one, and before the first one was loaded. */
  const [cursor, setCursor] = useState<string | null>(null)
  const [step, setStep] = useState<UploadPages['step']>('loading')
  const newest = useRef(0)
  const count = useRef(0)
  count.current = uploads.length

  /** Loads a page. Only the newest request counts. */
  const load = useCallback(
    async (page: PageRequest, onFailed: () => void) => {
      const id = ++newest.current
      try {
        const { observations, next_cursor } = await request(page)
        if (id !== newest.current) return
        setUploads((before) => (page.cursor ? [...before, ...observations] : observations))
        setCursor(next_cursor ?? null)
        setStep('loaded')
      } catch {
        if (id === newest.current) onFailed()
      }
    },
    [request],
  )

  /** Loads the first page, or the one at the cursor. */
  const loadPage = useCallback(
    (from: string | null) => {
      setStep('loading')
      void load({ cursor: from }, () => setStep('failed'))
    },
    [load],
  )

  const refresh = useCallback(() => {
    const limit = Math.min(Math.max(count.current, DEFAULT_PAGE), MAX_PAGE)
    void load({ limit }, () => setStep((step) => (count.current > 0 || step === 'loaded' ? 'loaded' : 'failed')))
  }, [load])

  useEffect(() => {
    setUploads([])
    setCursor(null)
    loadPage(null)
    return () => {
      newest.current++
    }
  }, [loadPage])

  return { uploads, setUploads, step, hasMore: cursor !== null, loadNext: () => loadPage(cursor), refresh }
}
