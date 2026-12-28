// Uploading a large file in chunks. Everything else about uploads is in uploads.test.tsx.
import { screen, waitFor, within } from '@testing-library/react'
import { getResponse, http, HttpResponse } from 'msw'
import { afterEach, expect, test, vi } from 'vitest'
import type { FakeBackend } from './fake/backend'
import { SEED } from './fake/seed'
import { mp4File, pngFile } from './test/files'
import { openAsMember } from './test/member'
import { server } from './test/server'
import { asksBeforeClosing } from './test/tabs'
import { passSeconds, startAt } from './test/time'
import { holdAnswer, myUploads, notUploaded, picker, recordUploads, row } from './test/uploading'

// The sizes that decide how files are sent, a million times smaller. uploads.test.tsx has the real ones.
vi.mock('./uploads/sizes', () => ({ MAX_FILES: 20, SPLIT_ABOVE_BYTES: 80, MAX_BATCH_BYTES: 50 }))

afterEach(() => {
  vi.useRealTimers()
})

/** A recording of 120 bytes: three chunks of 50, 50 and 20 bytes. */
function recording(name = 'rec.mp4', seconds = 20) {
  const start = mp4File(name, seconds)
  return new File([start, 'x'.repeat(120 - start.size)], name, { type: 'video/mp4' })
}

function open(url = '/uploads', backend?: FakeBackend) {
  const app = openAsMember(url, { backend })
  app.backend.state.limits.chunkBytes = 50
  /** What was sent about uploads, in order: `whole`, `start`, `chunk 1`, …, `complete`. */
  const sent = () =>
    app.requests.flatMap(({ method, url }) => {
      const path = new URL(url).pathname
      if (method === 'POST' && path.endsWith('/uploads')) return 'whole'
      if (path.endsWith('/uploads/chunked')) return 'start'
      if (path.endsWith('/complete')) return 'complete'
      return path.match(/\/chunks\/(\d+)$/)?.slice(1).map((number) => `chunk ${number}`) ?? []
    })
  return { ...app, sent }
}

const LARGE = '/api/v1/uploads/chunked/:uid'
const chunkUrl = (number: number) => `${LARGE}/chunks/${number}`
const COMPLETE = `${LARGE}/complete`

/** Lets a chunk wait for `answer` before the fake backend gets it. */
function holdChunk(number: number) {
  const { held, answer } = holdAnswer()
  server.use(http.put(chunkUrl(number), () => held))
  return answer
}

const ALL = ['start', 'chunk 1', 'chunk 2', 'chunk 3', 'complete']

test('a large video is one entry with one progress bar, and becomes one upload', async () => {
  const { user, sent, requests } = open()
  const report = recordUploads()
  const answer = holdChunk(2)

  await user.upload(picker(), recording())

  await waitFor(() => expect(sent()).toEqual(['start', 'chunk 1', 'chunk 2']))
  const bar = screen.getByRole('progressbar', { name: 'rec.mp4' })
  expect(bar).toHaveAttribute('aria-valuenow', '41') // 50 of 120 bytes
  report(25, 50)
  expect(bar).toHaveAttribute('aria-valuenow', '62') // 75 of 120 bytes
  expect(screen.getByText('62% sent')).toBeInTheDocument()

  answer()

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  expect(sent()).toEqual(ALL)
  expect(requests.every((r) => r.headers.get('Authorization') === `Bearer ${SEED.memberToken}` && !r.url.includes('token='))).toBe(true)

  // It can be cancelled like any other upload of this device.
  expect(await row('rec.mp4')).toHaveTextContent('Waiting')
  await user.click(within(await row('rec.mp4')).getByRole('button', { name: 'Cancel rec.mp4' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel the upload' }))
  await waitFor(() => expect(screen.queryByRole('listitem', { name: 'rec.mp4' })).not.toBeInTheDocument())
})

test('other files wait for a large one, whatever its type, and the other way round', async () => {
  const { user, sent } = open()
  const large = new File([pngFile('large.png'), 'x'.repeat(100)], 'large.png', { type: 'image/png' })

  await user.upload(picker(), [pngFile('a.png'), large, pngFile('b.png')])

  expect(await screen.findByText('3 files uploaded.')).toBeInTheDocument()
  expect(sent()).toEqual(['whole', ...ALL, 'whole'])
  expect(await row('large.png')).toBeInTheDocument()
})

test('a large video goes on while the user navigates, and closing the tab meanwhile asks first', async () => {
  const { user, sent } = open()
  const answer = holdChunk(1)
  await user.upload(picker(), recording())
  await waitFor(() => expect(sent()).toHaveLength(2))

  await user.click(screen.getByRole('link', { name: 'Map' }))

  expect(asksBeforeClosing()).toBe(true)
  answer()
  await waitFor(() => expect(asksBeforeClosing()).toBe(false))
  expect(sent()).toEqual(ALL)
})

test('a full queue is reported before a large video is sent, and can be retried', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, backend, sent } = open()
  backend.state.limits.queuePerAlliance = 0

  await user.upload(picker(), recording())

  const problem = await screen.findByRole('alert')
  expect(problem).toHaveTextContent('There is no room for these files yet, so they were not uploaded.')
  expect(problem).toHaveTextContent('at most 0 files')
  expect(problem).toHaveTextContent('Your 1 file is still selected.')
  expect(screen.getByRole('button', { name: /^Retry in 0:(30|29)$/ })).toBeDisabled()
  expect(sent()).toEqual(['start'])

  backend.state.limits.queuePerAlliance = 30
  await passSeconds(31)
  await user.click(screen.getByRole('button', { name: 'Retry' }))

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(sent()).toEqual(['start', ...ALL])
})

test('when the queue fills up while a large video is sent, only the last step is repeated', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, backend, sent } = open()
  const answer = holdChunk(3)
  await user.upload(picker(), recording())
  await waitFor(() => expect(sent()).toHaveLength(4))
  backend.state.limits.queuePerAlliance = 0
  answer()

  expect(await screen.findByRole('alert')).toHaveTextContent('There is no room for these files yet, so they were not uploaded.')
  // Nothing has to be sent again, and the page shows it.
  expect(screen.getByRole('progressbar', { name: 'rec.mp4' })).toHaveAttribute('aria-valuenow', '100')
  expect(screen.getByText('Sent, waiting for room in the queue')).toBeInTheDocument()
  // Still full after the wait.
  await passSeconds(31)
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await screen.findByRole('button', { name: /^Retry in/ })

  backend.state.limits.queuePerAlliance = 30
  await passSeconds(31)
  await user.click(screen.getByRole('button', { name: 'Retry' }))

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(sent()).toEqual([...ALL, 'complete', 'complete'])
})

/** Answers the first `times` requests in place of the fake backend, which gets the later ones. */
function failing(times: number, answer: () => Response | Promise<Response>) {
  let left = times
  return () => (left-- > 0 ? answer() : undefined)
}
/** An answer that isn't from the server, but from something in front of it. */
const foreign = (status: number) => () => new HttpResponse('<html>Sorry</html>', { status, headers: { 'Content-Type': 'text/html' } })
/** The pauses before a failed request is sent again, with a little more for the request itself. */
const passPauses = () => passSeconds(23)
const bar = () => screen.getByRole('progressbar', { name: 'rec.mp4' })
const retryButton = () => screen.findByRole('button', { name: 'Retry' })

test('after a short interruption a large video goes on by itself, with growing pauses', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, sent } = open()
  server.use(http.put(chunkUrl(2), failing(3, () => HttpResponse.error())))
  await user.upload(picker(), recording())

  const before = ['start', 'chunk 1', 'chunk 2']
  await waitFor(() => expect(sent()).toEqual(before))
  await passSeconds(1)
  expect(sent()).toEqual(before)
  await passSeconds(2)
  expect(sent()).toEqual([...before, 'chunk 2'])
  await passSeconds(3)
  expect(sent()).toHaveLength(4)
  await passSeconds(3)
  expect(sent()).toEqual([...before, 'chunk 2', 'chunk 2'])
  await passSeconds(12)
  expect(sent()).toHaveLength(5)
  expect(bar()).toHaveAttribute('aria-valuenow', '41')
  expect(asksBeforeClosing()).toBe(true)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await passSeconds(4)

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(sent()).toEqual([...before, 'chunk 2', 'chunk 2', 'chunk 2', 'chunk 3', 'complete'])
})

test.each([
  ['a 502', foreign(502)],
  ['a 503 of the server', () => HttpResponse.json({ type: '/problems/internal', title: 'Error', status: 503 }, { status: 503, headers: { 'Content-Type': 'application/problem+json' } })],
  ['a limit of something in between', foreign(413)],
  ['an unknown page', foreign(404)],
  ['a login page', foreign(401)],
  ['too many requests', foreign(429)],
  ['a page in place of the answer', foreign(200)],
])('%s to a chunk or to completing is only an interruption', async (_, answer) => {
  startAt('2026-12-01T12:30:00Z')
  const { user, sent } = open()
  server.use(http.put(chunkUrl(1), failing(1, answer)), http.post(COMPLETE, failing(1, answer)))

  await user.upload(picker(), recording())
  await waitFor(() => expect(sent()).toHaveLength(2))
  await passSeconds(3)
  await waitFor(() => expect(sent()).toHaveLength(6))
  await passSeconds(3)

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(sent()).toEqual(['start', 'chunk 1', 'chunk 1', 'chunk 2', 'chunk 3', 'complete', 'complete'])
})

test('after a longer interruption, "Retry" goes on with the missing chunk', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, sent } = open()
  server.use(http.put(chunkUrl(2), failing(4, () => HttpResponse.error())))
  await user.upload(picker(), [recording(), pngFile('a.png')])
  await waitFor(() => expect(sent()).toHaveLength(3))
  await passPauses()

  const problem = await screen.findByRole('alert')
  expect(problem).toHaveTextContent('The files could not be sent. Make sure you are online')
  expect(problem).toHaveTextContent('Your 2 files are still selected.')
  expect(bar()).toHaveAttribute('aria-valuenow', '41')
  const before = ['start', 'chunk 1', 'chunk 2', 'chunk 2', 'chunk 2', 'chunk 2']
  await passSeconds(60)
  expect(sent()).toEqual(before)
  await user.click(await retryButton())

  expect(await screen.findByText('2 files uploaded.')).toBeInTheDocument()
  expect(sent()).toEqual([...before, 'chunk 2', 'chunk 3', 'complete', 'whole'])
})

test('a chunk that something in between never lets through stops the sending', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, sent } = open()
  server.use(http.put(chunkUrl(1), failing(4, foreign(429))))
  await user.upload(picker(), recording())
  await waitFor(() => expect(sent()).toHaveLength(2))
  await passPauses()

  expect(await screen.findByRole('alert')).toHaveTextContent("The server didn't take the files. Your 1 file is still selected.")
  await user.click(await retryButton())
  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
})

test('a refusal of the server itself is not retried', async () => {
  const { user, sent } = open()
  const refusal = { type: '/problems/forbidden', title: 'Forbidden', status: 403, detail: 'Not with this link.' }
  server.use(
    http.put(chunkUrl(2), failing(1, () => HttpResponse.json(refusal, { status: 403, headers: { 'Content-Type': 'application/problem+json' } }))),
  )
  await user.upload(picker(), recording())

  expect(await screen.findByRole('alert')).toHaveTextContent('Not with this link.')
  expect(sent()).toEqual(['start', 'chunk 1', 'chunk 2'])
})

/** Lets the first `times` requests to complete an upload arrive, but loses their answers. */
const loseAnswers = ({ backend }: ReturnType<typeof open>, times: number) => {
  let left = times
  server.use(
    http.post(COMPLETE, async ({ request }) => {
      if (left-- <= 0) return undefined
      await getResponse(backend.handlers, request)
      return HttpResponse.error()
    }),
  )
}

async function expectOneEditableUpload(user: ReturnType<typeof open>['user']) {
  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'All uploads' }))
  const all = await screen.findByRole('tabpanel', { name: 'All uploads' })
  expect(await within(all).findAllByRole('listitem', { name: 'rec.mp4' })).toHaveLength(1)
  await user.click(screen.getByRole('tab', { name: 'My uploads' }))
  // Its uploader may delete it, with the edit token.
  await user.click(within(await row('rec.mp4')).getByRole('link', { name: /rec\.mp4/ }))
  await user.click(await screen.findByRole('button', { name: 'Delete upload' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
  await myUploads()
  await waitFor(() => expect(screen.queryByRole('listitem', { name: 'rec.mp4' })).not.toBeInTheDocument())
}

test('when the answer to completing gets lost, it is asked for again, and there is one upload', async () => {
  startAt('2026-12-01T12:30:00Z')
  const app = open()
  loseAnswers(app, 1)
  await app.user.upload(picker(), recording())
  await waitFor(() => expect(app.sent()).toEqual(ALL))
  await passSeconds(3)

  await expectOneEditableUpload(app.user)
  expect(app.sent()).toEqual([...ALL, 'complete'])
})

test('when completing keeps failing, "Retry" sends nothing of the video again', async () => {
  startAt('2026-12-01T12:30:00Z')
  const app = open()
  loseAnswers(app, 4)
  await app.user.upload(picker(), recording())
  await waitFor(() => expect(app.sent()).toEqual(ALL))
  await passPauses()

  expect(await screen.findByRole('alert')).toHaveTextContent('The files could not be sent.')
  expect(bar()).toHaveAttribute('aria-valuenow', '100')
  expect(screen.getByText('Sent, but not confirmed yet')).toBeInTheDocument()
  await app.user.click(await retryButton())

  await expectOneEditableUpload(app.user)
  expect(app.sent()).toEqual([...ALL, ...Array<string>(4).fill('complete')])
})

test('"Discard" also deletes a large video that was accepted, although the answer got lost', async () => {
  startAt('2026-12-01T12:30:00Z')
  const app = open()
  loseAnswers(app, 4)
  await app.user.upload(picker(), recording())
  await waitFor(() => expect(app.sent()).toEqual(ALL))
  await passPauses()
  await retryButton()
  await app.user.click(screen.getByRole('tab', { name: 'All uploads' }))
  expect(await screen.findByRole('listitem', { name: 'rec.mp4' })).toBeInTheDocument()

  await app.user.click(screen.getByRole('button', { name: 'Discard' }))

  await waitFor(() => expect(app.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1))
  await app.user.click(screen.getByRole('tab', { name: 'My uploads' }))
  await app.user.click(screen.getByRole('tab', { name: 'All uploads' }))
  await waitFor(() => expect(screen.queryByRole('listitem', { name: 'rec.mp4' })).not.toBeInTheDocument())
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('a large video that expired in the meantime is sent from the beginning without asking', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, backend, sent } = open()
  server.use(http.put(chunkUrl(3), failing(4, () => HttpResponse.error())))
  await user.upload(picker(), recording())
  await waitFor(() => expect(sent()).toHaveLength(4))
  await passPauses()
  await screen.findByRole('alert')
  backend.clock.advance(31 * 60_000)

  await user.click(await retryButton())

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(sent().slice(-6)).toEqual(['chunk 3', ...ALL])
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('a large video that expired before it was completed is sent from the beginning, too', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, backend, sent } = open()
  server.use(http.post(COMPLETE, failing(4, foreign(502))))
  await user.upload(picker(), recording())
  await waitFor(() => expect(sent()).toEqual(ALL))
  await passPauses()
  await screen.findByRole('alert')
  backend.clock.advance(31 * 60_000)

  await user.click(await retryButton())

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(sent().slice(-6)).toEqual(['complete', ...ALL])
})

test('a connection that is too slow for the time an upload has does not send a video over and over', async () => {
  const { user, backend, sent } = open()
  server.use(
    http.put(chunkUrl(2), () => {
      backend.clock.advance(31 * 60_000)
      return undefined
    }),
  )
  await user.upload(picker(), recording())

  expect(await screen.findByRole('alert')).toHaveTextContent("The server didn't take the files.")
  const once = ['start', 'chunk 1', 'chunk 2']
  expect(sent()).toEqual([...once, ...once])
  expect(screen.getByText('Not sent yet')).toBeInTheDocument()
  await user.click(await retryButton())
  await waitFor(() => expect(sent()).toEqual([...once, ...once, ...once, ...once]))
  expect(await screen.findByRole('alert')).toBeInTheDocument()
})

test('after a reload of the page, a large video is sent from the beginning', async () => {
  startAt('2026-12-01T12:30:00Z')
  const first = open()
  await stopAfterOneChunk(first)
  first.unmount()

  const { user, sent } = open('/uploads', first.backend)
  expect(screen.queryByRole('region', { name: 'Upload progress' })).not.toBeInTheDocument()
  await user.upload(picker(), recording())

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(sent()).toEqual(ALL)
})

test('a large file over the size limit is explained, and nothing of it is sent', async () => {
  const { user, backend, sent } = open()
  backend.state.limits.maxFileBytes = 100

  await user.upload(picker(), recording())

  expect(await notUploaded('rec.mp4')).toHaveTextContent('This file is too large')
  expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  expect(sent()).toEqual(['start'])
})

test('a large video that is not accepted, or uploaded already, is explained like a small one', async () => {
  const { user } = open()
  await user.upload(picker(), recording('long.mp4', 240))
  expect(await notUploaded('long.mp4')).toHaveTextContent('The video is 240.0 s long; it may be at most 180 s')

  await user.upload(picker(), recording())
  await row('rec.mp4')
  await user.upload(picker(), recording())
  expect(await notUploaded('rec.mp4')).toHaveTextContent('Already uploaded')
})

/** Stops the sending of a video after its first chunk. Needs `startAt()`. */
async function stopAfterOneChunk({ user, sent }: ReturnType<typeof open>) {
  server.use(http.put(chunkUrl(2), failing(4, () => HttpResponse.error())))
  await user.upload(picker(), recording())
  await waitFor(() => expect(sent()).toHaveLength(3))
  await passPauses()
  expect(await screen.findByRole('alert')).toHaveTextContent('The files could not be sent.')
}

test('"Discard" frees the place of a large video for another one', async () => {
  startAt('2026-12-01T12:30:00Z')
  const app = open()
  app.backend.state.limits.unfinishedPerAlliance = 1
  await stopAfterOneChunk(app)

  await app.user.click(screen.getByRole('button', { name: 'Discard' }))

  expect(screen.queryByRole('region', { name: 'Upload progress' })).not.toBeInTheDocument()
  await waitFor(() => expect(app.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1))
  await app.user.upload(picker(), recording('other.mp4', 30))
  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
})

test('another large video waits until the discarded one has freed its place', async () => {
  startAt('2026-12-01T12:30:00Z')
  const app = open()
  app.backend.state.limits.unfinishedPerAlliance = 1
  await stopAfterOneChunk(app)
  const { held, answer } = holdAnswer()
  server.use(http.delete(LARGE, () => held))
  await app.user.click(screen.getByRole('button', { name: 'Discard' }))

  await app.user.upload(picker(), recording('other.mp4', 30))
  await waitFor(() => expect(app.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1))
  answer()

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(app.sent().slice(-6)).toEqual(['chunk 2', ...ALL])
})

test('"Discard" gives up a large video that waits for room in the queue, too', async () => {
  const app = open()
  app.backend.state.limits.unfinishedPerAlliance = 1
  const answer = holdChunk(3)
  await app.user.upload(picker(), recording())
  await waitFor(() => expect(app.sent()).toHaveLength(4))
  app.backend.state.limits.queuePerAlliance = 0
  answer()
  await app.user.click(await screen.findByRole('button', { name: 'Discard' }))

  app.backend.state.limits.queuePerAlliance = 30
  await waitFor(() => expect(app.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1))
  await app.user.upload(picker(), recording('other.mp4', 30))
  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
})

test('nothing is shown when a large video could not be discarded on the server', async () => {
  startAt('2026-12-01T12:30:00Z')
  const app = open()
  await stopAfterOneChunk(app)
  server.use(http.delete(LARGE, () => HttpResponse.error()))

  await app.user.click(screen.getByRole('button', { name: 'Discard' }))

  await waitFor(() => expect(app.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1))
  expect(screen.queryByRole('region', { name: 'Upload progress' })).not.toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('too many unfinished large videos are reported before another one is sent', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, backend, sent } = open()
  backend.state.limits.unfinishedPerAlliance = 0

  await user.upload(picker(), recording())

  const problem = await screen.findByRole('alert')
  expect(problem).toHaveTextContent('There is no room for these files yet, so they were not uploaded.')
  expect(problem).toHaveTextContent('Your alliance can have at most 0 unfinished uploads of large files.')
  expect(screen.getByRole('button', { name: /^Retry in (1:00|0:59)$/ })).toBeDisabled()
  expect(sent()).toEqual(['start'])
})
