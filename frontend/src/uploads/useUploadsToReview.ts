import { useCallback, useEffect, useRef } from 'react'
import { useAccess } from '../access/AccessProvider'
import { useApi } from '../api/context'
import type { UploadFilter } from '../api/types'
import { useCycleEnd } from '../lib/useCycleEnd'
import { newestFirst } from './myUploads'
import { onUploadChanged, onUploadFinished } from './uploadEvents'
import { useUploadPages, type PageRequest, type UploadPages } from './useUploadPages'

const NEEDS_REVIEW: UploadFilter = { needs_review: true }

/** The highest number that is shown as it is. */
const MAX_NUMBER = 99

/** How many uploads need a review. The list has loaded more than MAX_NUMBER if there are as many. */
export function numberToReview({ uploads: { length } }: UploadPages): { shown: string; spoken: string } | null {
  if (length === 0) return null
  if (length > MAX_NUMBER) return { shown: `${MAX_NUMBER}+`, spoken: `more than ${MAX_NUMBER} uploads need review` }
  return { shown: String(length), spoken: length === 1 ? '1 upload needs review' : `${length} uploads need review` }
}

/**
 * The uploads that need a review: all of the alliance for an admin, and for a
 * member those that this device has an edit token for. They are loaded again
 * whenever that may have changed, and when their list is opened (`isOpen`).
 */
export function useUploadsToReview(isOpen: boolean): UploadPages {
  const api = useApi()
  const { alliance, tokenStore } = useAccess()
  const allianceId = alliance?.allianceId
  const isAdmin = alliance?.role === 'admin'

  const request = useCallback(
    async (page: PageRequest) => {
      // A page has enough uploads for the number.
      if (isAdmin) return api.listAllianceUploads(NEEDS_REVIEW, { ...page, limit: Math.max(page.limit ?? 0, MAX_NUMBER + 1) })
      const own = allianceId ? tokenStore.editableUploads(allianceId) : []
      // All at once: each request has its own pages, so together they have none.
      return { observations: (await api.listUploads(own, NEEDS_REVIEW)).sort(newestFirst) }
    },
    [allianceId, api, isAdmin, tokenStore],
  )
  const pages = useUploadPages(request)
  const { refresh } = pages

  useEffect(() => {
    if (!allianceId) return
    const unsubscribe = [onUploadFinished(allianceId, refresh), onUploadChanged(allianceId, refresh)]
    return () => unsubscribe.forEach((stop) => stop())
  }, [allianceId, refresh])
  useCycleEnd(refresh)

  const wasOpen = useRef(isOpen)
  useEffect(() => {
    if (isOpen && !wasOpen.current) refresh()
    wasOpen.current = isOpen
  }, [isOpen, refresh])

  return pages
}
