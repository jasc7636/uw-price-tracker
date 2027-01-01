import type { ObservationSummary } from '../api/types'

/** The BroadcastChannel on which every tab is told what happened to uploads: by the tab that follows them, or by one that changed one. */
export const UPLOADS_CHANNEL = 'uw.uploads'

export type UploadEvent =
  /** An upload was read, or failed: the alliance's prices may have changed. */
  | { type: 'upload-finished'; allianceId: string }
  /** An upload was corrected or deleted from this device, or may have been: the answer got lost. */
  | { type: 'upload-changed'; allianceId: string }
  /**
   * The newest state of some uploads, so that the other tabs need not ask for it.
   * `announced`: the sender saw that one of them finished, and sends `upload-finished` too.
   */
  | { type: 'uploads-loaded'; allianceId: string; uploads: ObservationSummary[]; announced: boolean }

/**
 * Calls `listener` at every event of this type in the alliance. Returns the
 * unsubscribe function. A channel doesn't hear its own messages: the sender
 * needs one of its own for this tab to be told too.
 */
function onEvent(type: UploadEvent['type'], allianceId: string, listener: () => void): () => void {
  const channel = new BroadcastChannel(UPLOADS_CHANNEL)
  channel.onmessage = ({ data }: MessageEvent<UploadEvent>) => {
    if (data.type === type && data.allianceId === allianceId) listener()
  }
  return () => channel.close()
}

/** Calls `listener` whenever an upload of the alliance finished. Returns the unsubscribe function. */
export const onUploadFinished = (allianceId: string, listener: () => void) => onEvent('upload-finished', allianceId, listener)

/** Calls `listener` whenever an upload of the alliance was corrected or deleted from this device, in any tab. Returns the unsubscribe function. */
export const onUploadChanged = (allianceId: string, listener: () => void) => onEvent('upload-changed', allianceId, listener)

/** Tells every tab, this one too, that an upload was corrected or deleted. */
export function tellUploadChanged(allianceId: string) {
  const channel = new BroadcastChannel(UPLOADS_CHANNEL)
  channel.postMessage({ type: 'upload-changed', allianceId } satisfies UploadEvent)
  channel.close()
}
