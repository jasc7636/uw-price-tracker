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

/** The upload was read, but shows none of the screens that prices are read from. */
export const hasNoKnownScreen = ({ status, screens }: Pick<ObservationSummary, 'status' | 'screens'>) =>
  status === 'done' && screens.length > 0 && screens.every((screen) => screen === 'unknown')

export const isUploadStatus = (name: string | null): name is UploadStatus => name != null && Object.hasOwn(UPLOAD_STATUS, name)
