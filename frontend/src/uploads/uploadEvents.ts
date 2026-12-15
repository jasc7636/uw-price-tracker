import type { ObservationSummary } from '../api/types'

/** The BroadcastChannel on which the tab that follows the uploads tells every tab what happened. */
export const UPLOADS_CHANNEL = 'uw.uploads'

export type UploadEvent =
  /** An upload was read, or failed: the alliance's prices may have changed. */
  | { type: 'upload-finished'; allianceId: string }
  /**
   * The newest state of some uploads, so that the other tabs need not ask for it.
   * `announced`: the sender saw that one of them finished, and sends `upload-finished` too.
   */
  | { type: 'uploads-loaded'; allianceId: string; uploads: ObservationSummary[]; announced: boolean }

/**
 * Calls `listener` whenever an upload of the alliance finished. Returns the
 * unsubscribe function. A channel doesn't hear its own messages: the sender
 * needs one of its own for this tab to be told too.
 */
export function onUploadFinished(allianceId: string, listener: () => void): () => void {
  const channel = new BroadcastChannel(UPLOADS_CHANNEL)
  channel.onmessage = ({ data }: MessageEvent<UploadEvent>) => {
    if (data.type === 'upload-finished' && data.allianceId === allianceId) listener()
  }
  return () => channel.close()
}
