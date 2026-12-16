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

/** Changes local storage the way another tab does: this one only gets the events. Without a change, it hears of those made before. */
export function inAnotherTab(change = () => {}) {
  change()
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'uw.alliances', storageArea: localStorage }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'uw.activeAlliance', storageArea: localStorage }))
  })
}

/** Whether the app would have the browser ask before the tab is closed. */
export const asksBeforeClosing = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
