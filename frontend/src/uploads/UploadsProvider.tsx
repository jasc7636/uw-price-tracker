import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useAccess } from '../access/AccessProvider'
import { ApiError, isOutdated, type KnownUpload } from '../api/client'
import { ApiContext } from '../api/context'
import type { Editor, Observation, ObservationPatch, ObservationSummary } from '../api/types'
import { createMyUploads, isPending, type MyUploads } from './myUploads'
import { tellUploadChanged } from './uploadEvents'
import { createUploadQueue, type UploadQueue } from './uploadQueue'

interface Uploads {
  queue: UploadQueue
  myUploads: MyUploads
  /** Opens the device's file picker, on a phone its gallery. What the user picks is uploaded. Call it from a click. */
  pickFiles(): void
  /** As whom this device may change or delete an upload: its uploader, with the edit token that covers it, or else an admin. Null: it may not. */
  mayEditAs(uploadId: string): Editor | null
  /** Saves changes to an upload and its readings, and returns it as it is now. Null: it was deleted in the meantime. Fails with isOutdated() when it was changed. */
  updateUpload(upload: KnownUpload, patch: ObservationPatch): Promise<Observation | null>
  /** Deletes an upload. One that is gone already is no error. Fails with isOutdated() when it was changed or finished in the meantime. */
  deleteUpload(upload: KnownUpload): Promise<void>
  /**
   * Deletes an upload that isn't finished. A list may not know yet that it is,
   * so the server is asked first: a finished one keeps its readings, and is
   * returned. Null: it was deleted, or was gone already.
   */
  cancelUpload(uploadId: string): Promise<ObservationSummary | null>
}

const UploadsContext = createContext<Uploads | null>(null)

/** The uploads of the active alliance. */
export function useUploads(): Uploads {
  const uploads = useContext(UploadsContext)
  if (!uploads) throw new Error('UploadsProvider missing, or no alliance is active')
  return uploads
}

// Types only, no file extensions: with those, phones offer their files instead of the gallery.
const ACCEPT = 'image/png,image/jpeg,image/webp,video/mp4,video/quicktime'

/** Sends and follows uploads. It sits above the pages, so that neither stops when the user navigates. */
export function UploadsProvider({ children }: { children: ReactNode }) {
  const { alliance, tokenStore } = useAccess()
  const api = useContext(ApiContext)
  const allianceId = alliance?.allianceId
  const isAdmin = alliance?.role === 'admin'
  const input = useRef<HTMLInputElement>(null)

  // One per alliance, kept after a switch to another: its files are still being sent.
  const [queues] = useState(() => new Map<string, UploadQueue>())
  const ofAlliance = useMemo(() => {
    if (!allianceId || !api) return null
    const queue = queues.get(allianceId) ?? createUploadQueue(allianceId, tokenStore)
    queues.set(allianceId, queue)
    const myUploads = createMyUploads(allianceId, api, tokenStore)
    /** Runs a request that changes an upload, with the edit token that covers it, if there is one. Null: the upload is gone. */
    const change = async <T,>(id: string, send: (editToken: string | null) => Promise<T>): Promise<T | null> => {
      const editToken = tokenStore.editTokens().get(id) ?? null
      try {
        return await send(editToken)
      } catch (error) {
        // An edit token stops working when the last upload it covers is deleted.
        const gone = error instanceof ApiError && (error.status === 404 || (error.status === 401 && editToken !== null))
        if (!gone) throw error
        return null
      }
    }
    /** For this device's uploads, after one turned out to be different from what its list shows. */
    const reloadIfMine = (id: string) => {
      if (tokenStore.myUploads(allianceId).includes(id)) myUploads.reload()
    }
    const updateUpload = async (upload: KnownUpload, patch: ObservationPatch) => {
      const { id } = upload
      try {
        const changed = await change(id, (editToken) => api.updateObservation(upload, patch, editToken))
        if (!changed) tokenStore.removeUploads([id])
        return changed
      } finally {
        reloadIfMine(id)
        tellUploadChanged(allianceId)
      }
    }
    const deleteUpload = async (upload: KnownUpload) => {
      try {
        await change(upload.id, (editToken) => api.deleteObservation(upload, editToken))
        tokenStore.removeUploads([upload.id])
      } finally {
        tellUploadChanged(allianceId)
      }
    }
    const cancelUpload = async (id: string): Promise<Observation | null> => {
      try {
        const upload = await api.getObservation(id)
        if (!isPending(upload)) {
          reloadIfMine(id)
          return upload
        }
        await deleteUpload(upload)
        return null
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null
        // It was finished in between: the next answer says so.
        if (isOutdated(error)) return cancelUpload(id)
        throw error
      }
    }
    return { queue, myUploads, pickFiles: () => input.current?.click(), updateUpload, deleteUpload, cancelUpload }
  }, [allianceId, api, queues, tokenStore])
  useEffect(() => ofAlliance?.myUploads.start(), [ofAlliance])

  const editTokens = useSyncExternalStore(tokenStore.subscribe, tokenStore.editTokens)
  const uploads = useMemo(() => {
    const mayEditAs = (id: string): Editor | null => (editTokens.has(id) ? 'uploader' : isAdmin ? 'admin' : null)
    return ofAlliance && { ...ofAlliance, mayEditAs }
  }, [editTokens, isAdmin, ofAlliance])

  return (
    <UploadsContext.Provider value={uploads}>
      {uploads && (
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          aria-label="Screenshots and recordings to upload"
          onChange={({ currentTarget }) => {
            uploads.queue.add([...(currentTarget.files ?? [])])
            // So that picking the same file again is a change too.
            currentTarget.value = ''
          }}
        />
      )}
      {children}
    </UploadsContext.Provider>
  )
}
