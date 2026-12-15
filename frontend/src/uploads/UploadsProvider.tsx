import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAccess } from '../access/AccessProvider'
import { ApiError } from '../api/client'
import { ApiContext } from '../api/context'
import { createMyUploads, type MyUploads } from './myUploads'
import { createUploadQueue, type UploadQueue } from './uploadQueue'

interface Uploads {
  queue: UploadQueue
  myUploads: MyUploads
  /** Opens the device's file picker, on a phone its gallery. What the user picks is uploaded. Call it from a click. */
  pickFiles(): void
  /** Whether this device may change or delete an upload: with the edit token that covers it, or as an admin. */
  mayEdit(uploadId: string): boolean
  /** Deletes an upload. One that is gone already is no error. */
  deleteUpload(uploadId: string): Promise<void>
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
  const uploads = useMemo(() => {
    if (!allianceId || !api) return null
    const queue = queues.get(allianceId) ?? createUploadQueue(allianceId, tokenStore)
    queues.set(allianceId, queue)
    return {
      queue,
      myUploads: createMyUploads(allianceId, api, tokenStore),
      pickFiles: () => input.current?.click(),
      mayEdit: (id: string) => isAdmin || tokenStore.editTokenFor(id) !== null,
      deleteUpload: async (id: string) => {
        const editToken = tokenStore.editTokenFor(id)
        try {
          await api.deleteObservation(id, editToken)
        } catch (error) {
          // An edit token stops working when the last upload it covers is deleted.
          const gone = error instanceof ApiError && (error.status === 404 || (error.status === 401 && editToken !== null))
          if (!gone) throw error
        }
        tokenStore.removeUploads([id])
      },
    }
  }, [allianceId, api, isAdmin, queues, tokenStore])
  useEffect(() => uploads?.myUploads.start(), [uploads])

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
