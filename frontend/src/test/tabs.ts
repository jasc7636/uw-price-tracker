import { act } from '@testing-library/react'
import { vi } from 'vitest'
import { UPLOADS_CHANNEL, type UploadEvent } from '../uploads/uploadEvents'

/** Shows or hides the tab. */
export function setVisible(visible: boolean) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visible ? 'visible' : 'hidden')
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

/** Sends an event the way another tab does. */
export function broadcast(event: UploadEvent) {
  const channel = new BroadcastChannel(UPLOADS_CHANNEL)
  channel.postMessage(event)
  channel.close()
}
