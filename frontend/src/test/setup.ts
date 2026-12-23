import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { createLocks } from './locks'
import { server } from './server'

// Browser features the app and the Radix components need and jsdom doesn't have.
Object.defineProperty(navigator, 'locks', { value: createLocks(), configurable: true })
window.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}
Element.prototype.scrollIntoView ??= () => {}

// Waits end as soon as what they wait for is there. The time they may take is
// for slow or busy machines, where jsdom runs several times slower: 1 s, the
// default, made tests fail that pass alone.
configure({ asyncUtilTimeout: 5000 })

// A request no handler answers fails the test: the app must only call the API.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))

afterEach(() => {
  cleanup()
  server.resetHandlers()
  localStorage.clear()
  sessionStorage.clear()
  history.replaceState(null, '', '/')
})

afterAll(() => server.close())
