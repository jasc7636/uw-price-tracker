import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../App'
import { createFakeBackend, type FakeBackend } from '../fake/backend'
import { server } from './server'

/**
 * Renders the whole app at `url` (path, query and fragment), the way a
 * browser opens it, with a fake backend answering every API call. `requests`
 * lists every request the app has sent since then.
 */
export function renderApp(url = '/', { backend = createFakeBackend() }: { backend?: FakeBackend } = {}) {
  server.use(...backend.handlers)
  const requests: Request[] = []
  server.events.removeAllListeners()
  server.events.on('request:start', ({ request }) => {
    // A copy: the backend reads the body of the original.
    requests.push(request.clone())
  })
  history.replaceState(null, '', url)
  const user = userEvent.setup()
  const view = render(<App />)
  return { ...view, user, backend, requests }
}
