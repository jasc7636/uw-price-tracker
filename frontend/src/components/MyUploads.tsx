import { useEffect, useSyncExternalStore } from 'react'
import { useUploads } from '../uploads/UploadsProvider'
import { UploadList } from './UploadList'

const MESSAGE = {
  loading: 'Loading your uploads…',
  error: 'Your uploads could not be loaded.',
  done: 'No uploads from this device yet.',
}

/** The uploads made from this device. */
export function MyUploads() {
  const { myUploads } = useUploads()
  const { status, uploads } = useSyncExternalStore(myUploads.subscribe, myUploads.read)
  useEffect(() => myUploads.reload(), [myUploads])
  const message = status === 'done' && uploads.length > 0 ? null : MESSAGE[status]
  return <UploadList uploads={uploads} message={message} onRetry={status === 'error' ? myUploads.reload : undefined} />
}
