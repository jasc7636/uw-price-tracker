// Uploading files, and following this device's uploads until they were read.
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, test, vi } from 'vitest'
import type { ObservationList } from './api/types'
import { App } from './App'
import { createFakeBackend } from './fake/backend'
import { SEED, SEED_MEDIA } from './fake/seed'
import { cutOffPngFile, mp4File, pngFile } from './test/files'
import { NORTHERN, openAsMember } from './test/member'
import { renderApp } from './test/renderApp'
import { server } from './test/server'
import { storeAlliances } from './test/storedAlliances'
import { isForReview, listRequests, storeUploads } from './test/storedUploads'
import { asksBeforeClosing, broadcast, setVisible } from './test/tabs'
import { passSeconds, startAt } from './test/time'
import { holdAnswer, myUploads, notUploaded, picker, recordUploads, row } from './test/uploading'
import { appUrl } from './test/url'

afterEach(() => {
  vi.useRealTimers()
})

const files = (count: number) => Array.from({ length: count }, (_, i) => pngFile(`shot-${i + 1}.png`))
const sentUploads = (requests: Request[]) => requests.filter((r) => r.method === 'POST')
const editTokens = () => JSON.parse(localStorage.getItem('uw.editTokens') ?? '[]') as { allianceId: string; token: string | null; observations: { id: string; editable: boolean }[] }[]

/** Runs `before` on every upload request before the fake backend answers it. */
const holdUploads = (before: (request: Request) => Promise<void> | void) =>
  server.use(http.post('/api/v1/uploads', async ({ request }) => before(request.clone())))

// ---- Sending ----

test('picked files are uploaded, and appear as waiting', async () => {
  const { user, requests } = openAsMember('/uploads')
  expect(picker()).toHaveAttribute('multiple')
  expect(picker().accept.split(',')).toEqual(['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/quicktime'])

  await user.upload(picker(), [pngFile('a.png'), pngFile('b.png')])

  expect(await row('a.png')).toHaveTextContent('Waiting')
  expect(await row('b.png')).toHaveTextContent('Waiting')
  expect(screen.getByText('2 files uploaded.')).toBeInTheDocument()
  expect(sentUploads(requests)).toHaveLength(1)
  expect(sentUploads(requests)[0]!.headers.get('Authorization')).toBe(`Bearer ${SEED.memberToken}`)
  expect(sentUploads(requests)[0]!.url).not.toContain('token=')
})

test('23 files are sent as two requests, one after the other, each with its own edit token', async () => {
  const { user, backend } = openAsMember('/uploads')
  const sizes: number[] = []
  const { held, answer } = holdAnswer()
  backend.state.limits.queuePerAlliance = 100
  holdUploads(async (request) => {
    sizes.push((await request.formData()).getAll('files').length)
    if (sizes.length === 1) await held
  })

  const report = recordUploads()
  await user.upload(picker(), files(23))

  expect(await screen.findAllByRole('progressbar')).toHaveLength(2)
  report(450, 1000)
  expect(screen.getByRole('progressbar', { name: 'shot-1.png and 19 more' })).toHaveAttribute('aria-valuenow', '45')
  expect(screen.getByRole('progressbar', { name: 'shot-21.png and 2 more' })).toHaveAttribute('aria-valuenow', '0')
  await waitFor(() => expect(sizes).toEqual([20]))

  answer()

  expect(await screen.findByText('23 files uploaded.')).toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  expect(sizes).toEqual([20, 3])
  expect(editTokens().map((e) => [e.allianceId, e.observations.length])).toEqual([
    [SEED.alliance.id, 20],
    [SEED.alliance.id, 3],
  ])
  expect(new Set(editTokens().map((e) => e.token)).size).toBe(2)
  expect(editTokens().every((e) => e.token?.startsWith('uwe_') && e.observations.every((o) => o.editable))).toBe(true)
  expect(within(await myUploads()).getAllByRole('listitem')).toHaveLength(23)
})

test('the Upload button in the header opens the file picker, on the uploads page', async () => {
  const { user } = openAsMember('/map')
  const opened = vi.fn()
  picker().addEventListener('click', opened)

  await user.click(screen.getByRole('button', { name: 'Upload screenshots' }))

  expect(opened).toHaveBeenCalledOnce()
  expect(location.pathname).toBe('/uploads')

  await user.click(screen.getByRole('button', { name: 'Choose files' }))
  expect(opened).toHaveBeenCalledTimes(2)
})

/** What a drag or the clipboard carries. */
const carrying = (...files: File[]) => ({ files, types: files.length > 0 ? ['Files'] : ['text/plain'] })

test('files dropped on the page are uploaded', async () => {
  openAsMember('/uploads')
  await myUploads()

  const over = createEvent.dragOver(document.body, { dataTransfer: carrying(pngFile('dropped.png')) })
  fireEvent(document.body, over)
  expect(over.defaultPrevented).toBe(true)
  fireEvent.drop(document.body, { dataTransfer: carrying(pngFile('dropped.png')) })

  expect(await row('dropped.png')).toHaveTextContent('Waiting')
})

test('a pasted screenshot is uploaded, pasted text is not', async () => {
  const { requests } = openAsMember('/uploads')
  await myUploads()

  fireEvent.paste(document.body, { clipboardData: carrying() })
  fireEvent.paste(document.body, { clipboardData: carrying(pngFile('image.png')) })

  expect(await row('image.png')).toHaveTextContent('Waiting')
  expect(sentUploads(requests)).toHaveLength(1)
})

/** Asks to close the tab, and returns whether the browser would ask the user first. */

test('an upload goes on while the user navigates, and closing the tab meanwhile asks first', async () => {
  const { user, requests } = openAsMember('/uploads')
  const { held, answer } = holdAnswer()
  holdUploads(() => held)
  expect(asksBeforeClosing()).toBe(false)

  await user.upload(picker(), files(23))
  await user.click(screen.getByRole('link', { name: 'Map' }))

  expect(asksBeforeClosing()).toBe(true)
  answer()
  await waitFor(() => expect(editTokens()).toHaveLength(2))
  expect(sentUploads(requests)).toHaveLength(2)
  await waitFor(() => expect(asksBeforeClosing()).toBe(false))

  await user.click(screen.getByRole('link', { name: 'Uploads' }))
  expect(await screen.findByText('23 files uploaded.')).toBeInTheDocument()
  expect(within(await myUploads()).getAllByRole('listitem')).toHaveLength(23)
})

test('an upload belongs to the alliance it was started in, also after a switch to another one', async () => {
  storeAlliances(NORTHERN, { ...NORTHERN, allianceId: SEED.secondAlliance.id, name: 'Southern Cross', token: SEED.secondMemberToken })
  const { user, requests, backend } = renderApp('/uploads')
  backend.state.limits.queuePerAlliance = 100
  const { held, answer } = holdAnswer()
  holdUploads(() => held)
  await user.upload(picker(), files(23))

  await user.click(screen.getByRole('combobox', { name: 'Alliance' }))
  await user.click(screen.getByRole('option', { name: 'Southern Cross' }))
  answer()

  await waitFor(() => expect(editTokens()).toHaveLength(2))
  expect(editTokens().every((e) => e.allianceId === SEED.alliance.id)).toBe(true)
  for (const request of sentUploads(requests)) expect(request.headers.get('Authorization')).toBe(`Bearer ${SEED.memberToken}`)
  expect(within(await myUploads()).queryByRole('listitem')).not.toBeInTheDocument()
})

test('closing the tab asks first as long as any alliance has an upload on its way', async () => {
  storeAlliances(NORTHERN, { ...NORTHERN, allianceId: SEED.secondAlliance.id, name: 'Southern Cross', token: SEED.secondMemberToken })
  const { user } = renderApp('/uploads')
  const { held, answer } = holdAnswer()
  holdUploads((request) => (request.headers.get('Authorization') === `Bearer ${SEED.memberToken}` ? held : undefined))
  await user.upload(picker(), mp4File('large.mp4'))

  await user.click(screen.getByRole('combobox', { name: 'Alliance' }))
  await user.click(screen.getByRole('option', { name: 'Southern Cross' }))
  await user.upload(picker(), pngFile('small.png'))
  await row('small.png')

  expect(asksBeforeClosing()).toBe(true)
  answer()
  await waitFor(() => expect(asksBeforeClosing()).toBe(false))
})

// ---- What became of each file ----

test('a file the alliance has already says so and links to the existing upload, which is not editable', async () => {
  const { user } = openAsMember('/uploads')
  await user.upload(picker(), pngFile('first.png', 'same'))
  await row('first.png')
  const { id } = editTokens()[0]!.observations[0]!
  // Another member uploaded it, as far as this device knows.
  act(() => {
    localStorage.removeItem('uw.editTokens')
    window.dispatchEvent(new StorageEvent('storage', { key: 'uw.editTokens' }))
  })

  await user.upload(picker(), [pngFile('copy.png', 'same'), pngFile('new.png')])

  expect(await notUploaded('copy.png')).toHaveTextContent('Already uploaded')
  expect(within(await notUploaded('copy.png')).getByRole('link')).toHaveAttribute('href', `/uploads/${id}`)
  expect(screen.getByText('2 files uploaded.')).toBeInTheDocument()
  expect(editTokens()).toEqual([
    {
      allianceId: SEED.alliance.id,
      token: expect.stringMatching(/^uwe_/),
      observations: [
        { id, editable: false },
        { id: expect.any(String), editable: true },
      ],
    },
  ])
})

test("uploading one's own file again keeps its edit token", async () => {
  const { user } = openAsMember('/uploads')
  await user.upload(picker(), pngFile('first.png', 'same'))
  await row('first.png')
  const before = editTokens()

  await user.upload(picker(), pngFile('copy.png', 'same'))

  await notUploaded('copy.png')
  expect(editTokens()).toEqual(before)
})

const REJECTED: [string, File, RegExp][] = [
  ['an unsupported type', new File(['hello'], 'bad.png', { type: 'image/png' }), /type of file isn't supported/],
  ['a too large file', pngFile('bad.png', 'x'.repeat(200)), /too large/],
  ['a too long video', mp4File('bad.mp4', 240), /The video is 240.0 s long; it may be at most 180 s/],
  ['an unreadable file', cutOffPngFile('bad.png'), /can't be read/],
]

test.each(REJECTED)('%s is explained, next to files that are fine', async (_, bad, reason) => {
  const { user, backend } = openAsMember('/uploads')
  backend.state.limits.maxFileBytes = 150

  await user.upload(picker(), [bad, pngFile('good.png')])

  expect(await notUploaded(bad.name)).toHaveTextContent(reason)
  expect(await row('good.png')).toHaveTextContent('Waiting')
  expect(within(await myUploads()).getAllByRole('listitem')).toHaveLength(1)
})

test.each(REJECTED)('%s is explained, also when no other file was sent', async (_, bad, reason) => {
  const { user, backend } = openAsMember('/uploads')
  backend.state.limits.maxFileBytes = 150

  await user.upload(picker(), bad)

  expect(await notUploaded(bad.name)).toHaveTextContent(reason)
  expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  expect(editTokens()).toEqual([])
})

const MB = 1_000_000

/** Files that say they have these sizes in bytes. What is really sent stays small. */
const filesOfSizes = (...sizes: number[]) =>
  files(sizes.length).map((file, i) => Object.defineProperty(file, 'size', { value: sizes[i] }))

/** Uploads files of these sizes together, and returns the numbers of the files in each request. */
async function requestsFor(sizes: number[]) {
  const { user, backend } = openAsMember('/uploads')
  backend.state.limits.queuePerAlliance = 100
  const sent: number[][] = []
  holdUploads(async (request) => {
    const parts = (await request.formData()).getAll('files') as File[]
    sent.push(parts.map((file) => Number(file.name.match(/\d+/)![0])))
  })
  await user.upload(picker(), filesOfSizes(...sizes))
  await screen.findByText(sizes.length === 1 ? '1 file uploaded.' : `${sizes.length} files uploaded.`)
  return sent
}

/** The numbers from `first` to `last`. */
const range = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => first + i)

test.each<[string, number[], number[][]]>([
  ['80 MB in total go in one request', [30 * MB, 30 * MB, 20 * MB], [[1, 2, 3]]],
  ['a byte more than 80 MB is split', [30 * MB, 30 * MB, 20 * MB + 1], [[1], [2], [3]]],
  ['a batch has up to 50 MB', [20 * MB, 30 * MB, 25 * MB, 25 * MB], [[1, 2], [3, 4]]],
  ['a batch never has a byte more than 50 MB', [20 * MB, 30 * MB + 1, 25 * MB, 25 * MB], [[1], [2], [3, 4]]],
  ['a file over 50 MB goes alone, and the order stays', [10 * MB, 50 * MB + 1, 10 * MB, 20 * MB], [[1], [2], [3, 4]]],
  ['a single file of 80 MB is sent whole', [80 * MB], [[1]]],
  ['a batch has up to 20 files', [...Array<number>(21).fill(MB), 45 * MB, 45 * MB], [range(1, 20), [21, 22], [23]]],
  ['up to 80 MB, more than 20 files are split by their number only', Array<number>(21).fill(3.8 * MB), [range(1, 20), [21]]],
])('%s', async (_, sizes, expected) => {
  expect(await requestsFor(sizes)).toEqual(expected)
})

test('a file over 80 MB is sent in chunks of the size that the server says, in its turn', async () => {
  const { user, requests } = openAsMember('/uploads')
  let start: unknown
  // Stands in for the backend: what is really sent is too small for these chunks.
  server.use(
    http.post('/api/v1/uploads/chunked', async ({ request }) => {
      start = await request.json()
      return HttpResponse.json({ id: '01JF0000000000000000000000', chunk_size: 50 * MB, chunks: 2 }, { status: 201 })
    }),
    http.put('/api/v1/uploads/chunked/:uid/chunks/:number', () => new HttpResponse(null, { status: 204 })),
    http.post('/api/v1/uploads/chunked/:uid/complete', () =>
      HttpResponse.json({ observations: [{ file: 'shot-2.png', error: { type: 'unreadable' } }] }, { status: 202 }),
    ),
  )

  await user.upload(picker(), filesOfSizes(30 * MB, 80 * MB + 1, 30 * MB))

  expect(await screen.findByText('2 files uploaded.')).toBeInTheDocument()
  expect(start).toEqual({ file: 'shot-2.png', size: 80 * MB + 1 })
  const chunked = '/api/v1/uploads/chunked/01JF0000000000000000000000'
  expect(requests.filter((r) => r.method !== 'GET').map((r) => new URL(r.url).pathname)).toEqual([
    '/api/v1/uploads',
    '/api/v1/uploads/chunked',
    `${chunked}/chunks/1`,
    `${chunked}/chunks/2`,
    `${chunked}/complete`,
    '/api/v1/uploads',
  ])
})

test('batches are sent one after another, and each upload can be cancelled, whichever batch it was in', async () => {
  const { user, requests } = openAsMember('/uploads')
  const { held, answer } = holdAnswer()
  holdUploads(() => held)

  await user.upload(picker(), filesOfSizes(45 * MB, 45 * MB))

  expect(await screen.findAllByRole('progressbar')).toHaveLength(2)
  await waitFor(() => expect(sentUploads(requests)).toHaveLength(1))
  // Long enough for a second request, if it didn't wait for the first.
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
  expect(sentUploads(requests)).toHaveLength(1)
  answer()
  expect(await screen.findByText('2 files uploaded.')).toBeInTheDocument()
  expect(sentUploads(requests)).toHaveLength(2)

  for (const file of ['shot-1.png', 'shot-2.png']) {
    await user.click(within(await row(file)).getByRole('button', { name: `Cancel ${file}` }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel the upload' }))
    await waitFor(async () => expect(within(await myUploads()).queryByRole('listitem', { name: file })).not.toBeInTheDocument())
  }
  expect(editTokens()).toEqual([])
})

test('a batch that is still too large is sent in halves', async () => {
  const { user, backend, requests } = openAsMember('/uploads')
  // Each file really has some 40 bytes: two fit, four don't.
  backend.state.limits.maxRequestBytes = 100

  await user.upload(picker(), filesOfSizes(10 * MB, 10 * MB, 10 * MB, 10 * MB, 45 * MB))

  expect(await screen.findByText('5 files uploaded.')).toBeInTheDocument()
  // The four together, their halves, and the fifth.
  expect(sentUploads(requests)).toHaveLength(4)
})

test('files that are too large together are sent in smaller requests', async () => {
  const { user, backend, requests } = openAsMember('/uploads')
  backend.state.limits.maxRequestBytes = 100

  await user.upload(picker(), files(4))

  expect(await screen.findByText('4 files uploaded.')).toBeInTheDocument()
  expect(sentUploads(requests)).toHaveLength(3)
})

test('what became of the files stays on screen until it is dismissed, also while more are uploaded', async () => {
  const { user } = openAsMember('/uploads')
  await user.upload(picker(), cutOffPngFile('bad.png'))
  await notUploaded('bad.png')
  expect(screen.getByText('No new file was uploaded.')).toBeInTheDocument()
  await user.upload(picker(), pngFile('a.png'))
  await screen.findByText('1 file uploaded.')
  expect(await notUploaded('bad.png')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Dismiss the results' }))

  expect(screen.queryByText('1 file uploaded.')).not.toBeInTheDocument()
  expect(screen.queryByText('bad.png')).not.toBeInTheDocument()
})

// ---- When sending stops ----

test('a full queue keeps the files, and can be retried after the wait, not by itself', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, backend, requests } = openAsMember('/uploads')
  backend.state.limits.queuePerAlliance = 20

  await user.upload(picker(), files(23))

  const problem = await screen.findByRole('alert')
  expect(problem).toHaveTextContent('There is no room for these files yet, so they were not uploaded.')
  expect(problem).toHaveTextContent('at most 20 files')
  expect(problem).toHaveTextContent('Your 3 files are still selected.')
  // 20 files are ahead: 40 seconds.
  expect(screen.getByRole('button', { name: /^Retry in 0:(40|39)$/ })).toBeDisabled()
  expect(asksBeforeClosing()).toBe(false)

  await passSeconds(10)
  expect(screen.getByRole('button', { name: /^Retry in 0:(30|29)$/ })).toBeDisabled()
  await passSeconds(35)
  expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
  await passSeconds(60)
  expect(sentUploads(requests)).toHaveLength(2)

  await user.click(screen.getByRole('button', { name: 'Retry' }))

  expect(await screen.findByText('23 files uploaded.')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(sentUploads(requests)).toHaveLength(3)
})

test('the files a full queue keeps can be discarded', async () => {
  const { user, backend, requests } = openAsMember('/uploads')
  backend.state.limits.queuePerAlliance = 1
  await user.upload(picker(), files(2))

  await user.click(await screen.findByRole('button', { name: 'Discard' }))

  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await user.upload(picker(), pngFile('other.png'))
  expect(await row('other.png')).toBeInTheDocument()
  expect(sentUploads(requests)).toHaveLength(2)
})

test('files that could not be sent can be sent again', async () => {
  const { user } = openAsMember('/uploads')
  server.use(http.post('/api/v1/uploads', () => HttpResponse.error(), { once: true }))
  await user.upload(picker(), pngFile('a.png'))

  expect(await screen.findByRole('alert')).toHaveTextContent('The files could not be sent. Make sure you are online')
  await user.click(screen.getByRole('button', { name: 'Retry' }))

  expect(await row('a.png')).toHaveTextContent('Waiting')
})

// ---- My uploads ----

const askedIds = (request: Request) => new URL(request.url).searchParams.getAll('id')

const [BOSTON, BOSTON_MISREAD] = SEED_MEDIA
const RECORDING = SEED_MEDIA[5]

test('an upload is listed with its thumbnail, times, cities and counts, and leads to its page', async () => {
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id, BOSTON_MISREAD.id] })
  const { requests } = openAsMember('/uploads')

  const upload = await row(BOSTON_MISREAD.file)

  expect(upload).toHaveTextContent('Done')
  expect(upload).toHaveTextContent('Boston')
  expect(upload).toHaveTextContent(/uploaded \d+ \w+,? \d\d:\d\d · captured \d+ \w+,? \d\d:\d\d/)
  expect(upload).toHaveTextContent('14 readings')
  expect(upload).toHaveTextContent('1 disputed')
  expect(await row(BOSTON.file)).not.toHaveTextContent('disputed')
  expect(within(upload).getByRole('link', { name: BOSTON_MISREAD.file })).toHaveAttribute('href', `/uploads/${BOSTON_MISREAD.id}`)
  const thumbnail = new URL(upload.querySelector('img')!.src)
  expect(thumbnail.pathname).toBe(`/api/v1/observations/${BOSTON_MISREAD.id}/media`)
  expect(thumbnail.searchParams.get('token')).toBe(SEED.memberToken)
  // Newest first.
  expect(within(await myUploads()).getAllByRole('listitem').map((r) => within(r).getByRole('link').textContent)).toEqual([
    BOSTON_MISREAD.file,
    BOSTON.file,
  ])
  expect(listRequests(requests)).toHaveLength(1)
})

test('an upload whose picture can not be shown has an icon instead', async () => {
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id] })
  openAsMember('/uploads')
  const upload = await row(BOSTON.file)

  fireEvent.error(upload.querySelector('img')!)

  expect(upload.querySelector('img')).not.toBeInTheDocument()
})

test('a recording is listed with the picture of its first frame with readings, loaded when its row comes near', async () => {
  storeUploads({ token: 'uwe_a', ids: [RECORDING.id] })
  openAsMember('/uploads')

  const upload = await row(RECORDING.file)

  const picture = upload.querySelector('img')!
  expect(picture).toHaveAttribute('loading', 'lazy')
  const address = new URL(picture.src)
  expect(address.pathname).toBe(`/api/v1/observations/${RECORDING.id}/frames/2733`)
  expect(address.searchParams.get('token')).toBe(SEED.memberToken)
  // Never the recording itself.
  expect(upload.querySelector('video')).not.toBeInTheDocument()
})

test('a recording whose picture can not be loaded has the film icon', async () => {
  storeUploads({ token: 'uwe_a', ids: [RECORDING.id] })
  openAsMember('/uploads')
  const upload = await row(RECORDING.file)

  fireEvent.error(upload.querySelector('img')!)

  expect(upload.querySelector('img, video')).not.toBeInTheDocument()
  expect(upload.querySelector('[data-icon=film]')).toBeInTheDocument()
})

test.each(['queued', 'processing', 'done', 'failed'] as const)('a recording without readings that is %s has the film icon', async (status) => {
  storeUploads({ token: 'uwe_a', ids: [RECORDING.id] })
  const backend = createFakeBackend()
  Object.assign(backend.state.observations[5]!, { status, readings: [], pictureTimes: [] })
  openAsMember('/uploads', { backend })

  const upload = await row(RECORDING.file)

  expect(upload.querySelector('img, video')).not.toBeInTheDocument()
  expect(upload.querySelector('[data-icon=film]')).toBeInTheDocument()
})

test('without uploads from this device, the list says so and asks for nothing', async () => {
  const { requests } = openAsMember('/uploads')

  expect(await screen.findByText('No uploads from this device yet.')).toBeInTheDocument()
  expect(listRequests(requests)).toEqual([])
})

test('more than 200 uploads are asked for in chunks, and those the server no longer has are forgotten', async () => {
  const unknown = Array.from({ length: 200 }, (_, i) => `01JF${String(i).padStart(22, '0')}`)
  storeUploads({ token: 'uwe_gone', ids: unknown }, { token: 'uwe_a', ids: [unknown[0]!.replace('01JF', '01JE'), BOSTON.id] })
  const { requests } = openAsMember('/uploads')

  expect(await row(BOSTON.file)).toBeInTheDocument()

  expect(listRequests(requests).map((r) => askedIds(r).length)).toEqual([200, 2])
  for (const request of listRequests(requests)) expect(new URL(request.url).searchParams.get('limit')).toBe('200')
  expect(editTokens()).toEqual([{ allianceId: SEED.alliance.id, token: 'uwe_a', observations: [{ id: BOSTON.id, editable: true }] }])
})

test('a list that could not be loaded can be tried again', async () => {
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id] })
  const backend = createFakeBackend()
  let broken = true
  backend.handlers.unshift(http.get('/api/v1/observations', ({ request }) => (broken && !isForReview(request) ? HttpResponse.error() : undefined)))
  const { user } = openAsMember('/uploads', { backend })

  expect(await screen.findByText('Your uploads could not be loaded.')).toBeInTheDocument()
  broken = false
  await user.click(screen.getByRole('button', { name: 'Try again' }))

  expect(await row(BOSTON.file)).toBeInTheDocument()
})

test('a failed upload gives its reason', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user } = openAsMember('/uploads')
  await user.upload(picker(), pngFile('fail.png'))

  await passSeconds(10)

  const upload = await row('fail.png')
  expect(upload).toHaveTextContent('Failed')
  expect(await within(upload).findByText("The file can't be read as an image.")).toBeInTheDocument()
  expect(within(upload).queryByRole('button', { name: /Cancel/ })).not.toBeInTheDocument()
})

test('a failed upload that was deleted in the meantime is removed', async () => {
  const backend = createFakeBackend()
  backend.state.observations[0]!.status = 'failed'
  // Deleted after the list was loaded, before its reason is.
  backend.handlers.unshift(
    http.get('/api/v1/observations/:id', () => {
      backend.state.observations.shift()
    }),
  )
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id] })
  openAsMember('/uploads', { backend })

  expect(await screen.findByText('No uploads from this device yet.')).toBeInTheDocument()
  expect(editTokens()).toEqual([])
})

test('a reason that could not be loaded says so', async () => {
  const backend = createFakeBackend()
  backend.state.observations[0]!.status = 'failed'
  backend.handlers.unshift(http.get('/api/v1/observations/:id', () => HttpResponse.error()))
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id] })
  openAsMember('/uploads', { backend })

  expect(await within(await row(BOSTON.file)).findByText('The reason could not be loaded.')).toBeInTheDocument()
})

test('forgetting an alliance forgets its uploads too', async () => {
  storeAlliances({ ...NORTHERN, invalid: true })
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id] })
  const { user } = renderApp('/')

  await user.click(await screen.findByRole('button', { name: 'Forget Northern Traders' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Forget' }))

  expect(editTokens()).toEqual([])
})

// ---- Following them ----

test('an upload moves from waiting to processing to done without a reload, and then nothing is asked any more', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, requests } = openAsMember('/uploads')
  await user.upload(picker(), pngFile('a.png'))
  expect(await row('a.png')).toHaveTextContent('Waiting')

  await passSeconds(3)
  await waitFor(async () => expect(await row('a.png')).toHaveTextContent('Processing'))
  await passSeconds(6)
  await waitFor(async () => expect(await row('a.png')).toHaveTextContent('Done'))
  expect(await row('a.png')).toHaveTextContent('Boston')

  const asked = listRequests(requests).length
  expect(asked).toBeLessThanOrEqual(5)
  await passSeconds(60)
  expect(listRequests(requests)).toHaveLength(asked)
})

test('a recording gets its picture once it was read, without a reload', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user } = openAsMember('/uploads')
  await user.upload(picker(), mp4File('rec.mp4'))
  expect(await row('rec.mp4')).toHaveTextContent('Waiting')
  expect((await row('rec.mp4')).querySelector('img, video')).not.toBeInTheDocument()

  await passSeconds(18)

  await waitFor(async () => expect(await row('rec.mp4')).toHaveTextContent('Done'))
  expect(new URL((await row('rec.mp4')).querySelector('img')!.src).pathname).toMatch(/^\/api\/v1\/observations\/\w+\/frames\/2733$/)
})

test('only the uploads that are not finished are asked for again, every 3 seconds, or every 15 in a hidden tab', async () => {
  startAt('2026-12-01T12:30:00Z')
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id] })
  const { user, requests, backend } = openAsMember('/uploads')
  await row(BOSTON.file)
  await user.upload(picker(), mp4File('b.mp4'))
  await row('b.mp4')
  backend.clock.advance(-3_600_000) // It stays waiting.
  const pending = editTokens()[1]!.observations[0]!.id
  let before = listRequests(requests).length

  await passSeconds(9.5)
  expect(listRequests(requests).slice(before).map(askedIds)).toEqual([[pending], [pending], [pending]])

  setVisible(false)
  before = listRequests(requests).length
  await passSeconds(14)
  expect(listRequests(requests)).toHaveLength(before)
  await passSeconds(17)
  expect(listRequests(requests)).toHaveLength(before + 2)

  setVisible(true)
  await waitFor(() => expect(listRequests(requests)).toHaveLength(before + 3))
})

test('uploads left unfinished by an earlier visit are followed on every page, and the prices reload when one is done', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, unmount, backend } = openAsMember('/uploads')
  await user.upload(picker(), pngFile('a.png'))
  await row('a.png')
  unmount()

  const { requests } = renderApp('/prices', { backend })
  await screen.findByRole('table')
  const priceRequests = () => requests.filter((r) => new URL(r.url).pathname === '/api/v1/prices').length
  expect(priceRequests()).toBe(1)

  await passSeconds(12)
  await waitFor(() => expect(priceRequests()).toBe(2))
})

test('prices reload also when an upload is done before it was seen waiting', async () => {
  const { user, requests, backend } = openAsMember('/prices')
  await screen.findByRole('table')
  server.use(
    http.get('/api/v1/observations', () => {
      backend.clock.advance(60_000)
    }),
  )

  await user.upload(picker(), pngFile('a.png'))

  await waitFor(() => expect(requests.filter((r) => new URL(r.url).pathname === '/api/v1/prices')).toHaveLength(2))
})

test('prices reload also when a tab opened since was the first to see that an upload is done', async () => {
  const backend = createFakeBackend()
  backend.state.observations[0]!.status = 'queued'
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id] })
  const { requests } = openAsMember('/prices', { backend })
  await screen.findByRole('table')
  const answer = (await (
    await fetch(appUrl(`/api/v1/observations?id=${BOSTON.id}`), { headers: { Authorization: `Bearer ${SEED.memberToken}` } })
  ).json()) as ObservationList
  const priceRequests = () => requests.filter((r) => new URL(r.url).pathname === '/api/v1/prices').length
  expect(priceRequests()).toBe(1)

  // That tab doesn't know that the upload was unfinished before, so it can't announce it.
  broadcast({ type: 'uploads-loaded', allianceId: SEED.alliance.id, uploads: [{ ...answer.observations[0]!, status: 'done' }], announced: false })

  await waitFor(() => expect(priceRequests()).toBe(2))
})

// ---- Several tabs ----

/** The app in a second tab: another instance, with the same local storage, locks and channels. */
function openSecondTab() {
  const tab = render(<App />)
  return { close: tab.unmount, uploads: () => within(within(tab.container).getByRole('tabpanel', { name: 'My uploads' })) }
}

test('only one of two tabs asks for news, and the other one hears them from it, until it has to take over', async () => {
  startAt('2026-12-01T12:30:00Z')
  const first = openAsMember('/uploads')
  await first.user.upload(picker(), [pngFile('a.png'), mp4File('b.mp4')])
  await row('a.png')
  const second = openSecondTab()
  const firstTab = () => within(within(first.container).getByRole('tabpanel', { name: 'My uploads' }))
  expect(await second.uploads().findByRole('listitem', { name: 'a.png' })).toHaveTextContent('Waiting')
  const before = listRequests(first.requests).length

  await passSeconds(9.5)

  // One tab asks three times in that time; two would ask six times.
  expect(listRequests(first.requests).length - before).toBeLessThanOrEqual(3)
  for (const tab of [firstTab, second.uploads]) {
    await waitFor(() => expect(tab().getByRole('listitem', { name: 'a.png' })).toHaveTextContent('Done'))
    expect(tab().getByRole('listitem', { name: 'b.mp4' })).toHaveTextContent('Processing')
  }

  second.close()
  await passSeconds(15)
  await waitFor(() => expect(firstTab().getByRole('listitem', { name: 'b.mp4' })).toHaveTextContent('Done'))
})

test('news from another tab show here without a request', async () => {
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id] })
  const { requests } = openAsMember('/uploads')
  await row(BOSTON.file)
  const answer = (await (await fetch(appUrl(`/api/v1/observations?id=${BOSTON.id}`), { headers: { Authorization: `Bearer ${SEED.memberToken}` } })).json()) as ObservationList
  const before = requests.length

  broadcast({ type: 'uploads-loaded', allianceId: SEED.alliance.id, uploads: [{ ...answer.observations[0]!, status: 'failed' }], announced: false })

  await waitFor(async () => expect(await row(BOSTON.file)).toHaveTextContent('Failed'))
  expect(listRequests(requests.slice(before))).toEqual([])
})

// ---- Cancel ----

const deletions = (requests: Request[]) => requests.filter((r) => r.method === 'DELETE')

test('a waiting upload is cancelled after a confirm, with the edit token that covers it', async () => {
  const { user, requests } = openAsMember('/uploads')
  await user.upload(picker(), [pngFile('a.png'), pngFile('b.png')])
  const { token, observations } = (await waitFor(() => {
    expect(editTokens()).toHaveLength(1)
    return editTokens()
  }))[0]!

  await user.click(within(await row('a.png')).getByRole('button', { name: 'Cancel a.png' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Keep it' }))
  expect(deletions(requests)).toEqual([])

  await user.click(within(await row('a.png')).getByRole('button', { name: 'Cancel a.png' }))
  const dialog = screen.getByRole('alertdialog', { name: 'Cancel this upload?' })
  expect(dialog).toHaveTextContent('a.png')
  await user.click(within(dialog).getByRole('button', { name: 'Cancel the upload' }))

  await waitFor(async () => expect(within(await myUploads()).getAllByRole('listitem')).toHaveLength(1))
  expect(deletions(requests).map((r) => [new URL(r.url).pathname, r.headers.get('Authorization')])).toEqual([
    [`/api/v1/observations/${observations[0]!.id}`, `Bearer ${token}`],
  ])
  expect(editTokens()).toEqual([{ allianceId: SEED.alliance.id, token, observations: [observations[1]] }])
})

/** Opens the uploads page with a waiting upload of another member, which this device tried to upload too. */
async function openWithDuplicate(role: 'member' | 'admin') {
  const backend = createFakeBackend()
  const other = backend.state.observations[0]!
  other.status = 'queued'
  storeAlliances({ ...NORTHERN, role, token: role === 'admin' ? SEED.adminToken : SEED.memberToken })
  storeUploads({ token: null, ids: [other.id], editable: false })
  const app = renderApp('/uploads', { backend })
  return { ...app, upload: await row(BOSTON.file) }
}

test("a member can't cancel an upload without its edit token, an admin can", async () => {
  const member = await openWithDuplicate('member')
  expect(member.upload).toHaveTextContent('Waiting')
  expect(within(member.upload).queryByRole('button')).not.toBeInTheDocument()
  member.unmount()

  const { user, upload, requests } = await openWithDuplicate('admin')
  await user.click(within(upload).getByRole('button', { name: `Cancel ${BOSTON.file}` }))
  await user.click(screen.getByRole('button', { name: 'Cancel the upload' }))

  expect(await screen.findByText('No uploads from this device yet.')).toBeInTheDocument()
  expect(deletions(requests)[0]!.headers.get('Authorization')).toBe(`Bearer ${SEED.adminToken}`)
})

test('cancelling an upload that is gone already just removes it, and keeps the alliance', async () => {
  const { user, backend } = openAsMember('/uploads')
  await user.upload(picker(), pngFile('a.png'))
  const upload = await row('a.png')
  const { id } = backend.state.observations.pop()!
  // An admin deleted it, and with it the edit token.
  backend.state.tokens.delete(editTokens()[0]!.token!)

  await user.click(within(upload).getByRole('button', { name: 'Cancel a.png' }))
  await user.click(screen.getByRole('button', { name: 'Cancel the upload' }))

  expect(await screen.findByText('No uploads from this device yet.')).toBeInTheDocument()
  expect(localStorage.getItem('uw.editTokens')).not.toContain(id)
  expect(location.pathname).toBe('/uploads')
})

test('an upload that could not be cancelled stays, and says so', async () => {
  const { user } = openAsMember('/uploads')
  await user.upload(picker(), pngFile('a.png'))
  server.use(http.delete('/api/v1/observations/:id', () => HttpResponse.error()))

  await user.click(within(await row('a.png')).getByRole('button', { name: 'Cancel a.png' }))
  await user.click(screen.getByRole('button', { name: 'Cancel the upload' }))

  expect(await within(await row('a.png')).findByRole('alert')).toHaveTextContent('could not be cancelled')
})
