import type { ObservationSummary } from '../api/types'
import type { BadgeTone } from '../components/Badge'
import type { IconName } from '../components/Icon'

export type UploadStatus = ObservationSummary['status']

/** How each status is named and shown, in the order an upload goes through them. */
export const UPLOAD_STATUS: Record<UploadStatus, { label: string; tone: BadgeTone; icon: IconName }> = {
  queued: { label: 'Waiting', tone: 'neutral', icon: 'clock' },
  processing: { label: 'Processing', tone: 'accent', icon: 'spinner' },
  done: { label: 'Done', tone: 'ok', icon: 'check' },
  failed: { label: 'Failed', tone: 'conflict', icon: 'alert' },
}

export const isUploadStatus = (name: string | null): name is UploadStatus => name != null && Object.hasOwn(UPLOAD_STATUS, name)
