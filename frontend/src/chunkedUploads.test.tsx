// Uploading a large file in chunks. Everything else about uploads is in uploads.test.tsx.
import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, test, vi } from 'vitest'
import { SEED } from './fake/seed'
import { mp4File, pngFile } from './test/files'
import { openAsMember } from './test/member'
import { server } from './test/server'
import { asksBeforeClosing } from './test/tabs'
import { passSeconds, startAt } from './test/time'
import { holdAnswer, notUploaded, picker, recordUploads, row } from './test/uploading'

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

function open(url = '/uploads') {
  const app = openAsMember(url)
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

/** Lets a chunk wait for `answer` before the fake backend gets it. */
function holdChunk(number: number) {
  const { held, answer } = holdAnswer()
  server.use(http.put(`/api/v1/uploads/chunked/:uid/chunks/${number}`, () => held))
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

test('a chunk that could not be sent stops the sending, and "Retry" sends the video again', async () => {
  const { user, sent } = open()
  server.use(http.put('/api/v1/uploads/chunked/:uid/chunks/2', () => HttpResponse.error(), { once: true }))

  await user.upload(picker(), [recording(), pngFile('a.png')])

  expect(await screen.findByRole('alert')).toHaveTextContent('The files could not be sent. Make sure you are online')
  expect(sent()).toEqual(['start', 'chunk 1', 'chunk 2'])
  await user.click(screen.getByRole('button', { name: 'Retry' }))

  expect(await screen.findByText('2 files uploaded.')).toBeInTheDocument()
  expect(sent()).toEqual(['start', 'chunk 1', 'chunk 2', ...ALL, 'whole'])
})

test('a chunk that is too large for something in between does not make the file too large', async () => {
  const { user, sent } = open()
  // Not from the server: the web hosting in front of it has a lower limit.
  server.use(http.put('/api/v1/uploads/chunked/:uid/chunks/1', () => new HttpResponse('Too large', { status: 413 }), { once: true }))

  await user.upload(picker(), recording())

  expect(await screen.findByRole('alert')).toHaveTextContent("The server didn't take the files. Your 1 file is still selected.")
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(sent()).toEqual(['start', 'chunk 1', ...ALL])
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

const LARGE = '/api/v1/uploads/chunked/:uid'

/** Lets an alliance have only one unfinished upload, and stops the sending of a video after its first chunk. */
async function stopAfterOneChunk({ user, backend }: ReturnType<typeof open>) {
  backend.state.limits.unfinishedPerAlliance = 1
  server.use(http.put(`${LARGE}/chunks/2`, () => HttpResponse.error(), { once: true }))
  await user.upload(picker(), recording())
  expect(await screen.findByRole('alert')).toHaveTextContent('The files could not be sent.')
}

test('"Discard" frees the place of a large video for another one', async () => {
  const app = open()
  await stopAfterOneChunk(app)

  await app.user.click(screen.getByRole('button', { name: 'Discard' }))

  expect(screen.queryByRole('region', { name: 'Upload progress' })).not.toBeInTheDocument()
  await waitFor(() => expect(app.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1))
  await app.user.upload(picker(), recording('other.mp4', 30))
  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
})

test('another large video waits until the discarded one has freed its place', async () => {
  const app = open()
  await stopAfterOneChunk(app)
  const { held, answer } = holdAnswer()
  server.use(http.delete(LARGE, () => held))
  await app.user.click(screen.getByRole('button', { name: 'Discard' }))

  await app.user.upload(picker(), recording('other.mp4', 30))
  await waitFor(() => expect(app.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1))
  answer()

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(app.sent()).toEqual(['start', 'chunk 1', 'chunk 2', ...ALL])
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
  const app = open()
  await stopAfterOneChunk(app)
  server.use(http.delete(LARGE, () => HttpResponse.error()))

  await app.user.click(screen.getByRole('button', { name: 'Discard' }))

  await waitFor(() => expect(app.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1))
  expect(screen.queryByRole('region', { name: 'Upload progress' })).not.toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('"Retry" does not need a second place for a video that is sent again', async () => {
  const app = open()
  await stopAfterOneChunk(app)

  await app.user.click(screen.getByRole('button', { name: 'Retry' }))

  expect(await screen.findByText('1 file uploaded.')).toBeInTheDocument()
  expect(app.sent()).toEqual(['start', 'chunk 1', 'chunk 2', ...ALL])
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
