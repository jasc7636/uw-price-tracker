import '@fontsource-variable/eb-garamond'
import '@fontsource/im-fell-english'
import './styles/global.scss'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'

// `npm run dev:mock`: the fake backend answers the API calls in the browser.
// The condition is static, so the build leaves the fake backend out.
if (import.meta.env.MODE === 'mock') {
  const { startFakeBackend } = await import('./fake/browser')
  await startFakeBackend()
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
