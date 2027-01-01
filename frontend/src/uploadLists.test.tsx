// Browsing the alliance's uploads: all of them with their filters, and those that need a review.
import { act, screen, waitFor, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, test, vi } from 'vitest'
import { createFakeBackend } from './fake/backend'
import { SEED, SEED_EARLIER, SEED_MEDIA } from './fake/seed'
import { mp4File, pngFile } from './test/files'
import { NORTHERN, openAsMember } from './test/member'
import { renderApp } from './test/renderApp'
import { server } from './test/server'
import { storeAlliances } from './test/storedAlliances'
import { listRequests, storeUploads } from './test/storedUploads'
import { passSeconds, startAt } from './test/time'

afterEach(() => {
  vi.useRealTimers()
})

const list = (name: string) => screen.findByRole('tabpanel', { name })
/** The file names of a list's rows, once it has any. */
const rows = async (name: string) =>
  (await within(await list(name)).findAllByRole('listitem')).map((row) => within(row).getByRole('link').textContent)
const sentQueries = (requests: Request[]) => listRequests(requests).map((r) => Object.fromEntries(new URL(r.url).searchParams))
const loadMore = () => screen.findByRole('button', { name: 'Load more' })

/** The file names of the seeded uploads, newest first. The last one is from before the last reset. */
const SEEDED = [...SEED_MEDIA.map((m) => m.file).reverse(), SEED_EARLIER.name]

/** A backend with this many uploads: old-1.png is the newest of the added ones, which are all older than the seeded ones of this cycle. */
function backendWithUploads(count: number) {
  const backend = createFakeBackend()
  const { observations } = backend.state
  const [first] = observations
  for (let i = 1; i <= count - SEEDED.length; i++) {
    const uploaded_at = new Date(Date.parse(first!.uploaded_at) - i * 60_000).toISOString()
    // Captured in the same price cycle as the first one, unless that has only just begun.
    const captured_at = new Date(Date.parse(first!.captured_at) - i * 1000).toISOString()
    // Before the one from the cycle before, so that the list stays in order.
    observations.splice(-1, 0, { ...first!, id: `01JE${String(i).padStart(22, '0')}`, file_name: `old-${i}.png`, uploaded_at, captured_at, readings: [] })
  }
  return backend
}

// ---- All uploads ----

test('all uploads of the alliance are listed, newest first, and more are loaded page by page', async () => {
  const { user, requests } = openAsMember('/uploads', { backend: backendWithUploads(60) })

  await user.click(screen.getByRole('tab', { name: 'All uploads' }))

  const firstPage = await rows('All uploads')
  expect(firstPage).toHaveLength(50)
  expect(firstPage.slice(0, SEED_MEDIA.length + 1)).toEqual([...SEEDED.slice(0, -1), 'old-1.png'])
  expect(sentQueries(requests)).toEqual([{}])

  await user.click(await loadMore())

  await waitFor(async () => expect(await rows('All uploads')).toHaveLength(60))
  expect((await rows('All uploads')).slice(48, 52)).toEqual(['old-40.png', 'old-41.png', 'old-42.png', 'old-43.png'])
  expect(sentQueries(requests)).toEqual([{}, { cursor: expect.any(String) }])
  expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
})

test('all uploads have a small picture: screenshots their original, and a recording its first frame with readings', async () => {
  openAsMember('/uploads?tab=all')
  await rows('All uploads')

  const all = within(await list('All uploads')).getAllByRole('listitem')
  const pictures = all.map((row) => new URL(row.querySelector('img')!.src).pathname.replace('/api/v1/observations/', ''))
  const newestFirst = [...[...SEED_MEDIA].reverse(), SEED_EARLIER]
  expect(pictures).toEqual(newestFirst.map((m) => (m.file.endsWith('.mp4') ? `${m.id}/frames/2733` : `${m.id}/media`)))
  expect(document.querySelector('video')).not.toBeInTheDocument()
})

test('the newest capture comes first, also when it was uploaded before older ones', async () => {
  const backend = createFakeBackend()
  const newest = backend.state.observations.find((o) => o.file_name === SEEDED[0])!
  // Uploaded last, but taken before every other one.
  newest.captured_at = new Date(Math.min(...backend.state.observations.map((o) => Date.parse(o.captured_at))) - 60_000).toISOString()
  const { user } = openAsMember('/uploads', { backend })

  await user.click(screen.getByRole('tab', { name: 'All uploads' }))

  const shown = await rows('All uploads')
  expect(shown).toHaveLength(SEEDED.length)
  expect(shown.at(-1)).toBe(newest.file_name)
})

test('the open tab is kept in the URL, and Back leads to the one before', async () => {
  const { user } = openAsMember('/uploads')
  expect(await list('My uploads')).toBeInTheDocument()

  await user.click(screen.getByRole('tab', { name: 'All uploads' }))
  expect(location.search).toBe('?tab=all')

  history.back()
  expect(await list('My uploads')).toBeInTheDocument()
})

test('a list, or a further page, that could not be loaded can be tried again', async () => {
  const backend = backendWithUploads(60)
  const failOnce = () => server.use(http.get('/api/v1/observations', () => HttpResponse.error(), { once: true }))
  const { user } = openAsMember('/uploads', { backend })
  failOnce()
  await user.click(screen.getByRole('tab', { name: 'All uploads' }))

  expect(await screen.findByText('The uploads could not be loaded.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await rows('All uploads')).toHaveLength(50)

  failOnce()
  await user.click(await loadMore())
  expect(await screen.findByText('More uploads could not be loaded.')).toBeInTheDocument()
  expect(await rows('All uploads')).toHaveLength(50)
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(async () => expect(await rows('All uploads')).toHaveLength(60))
})

test('an alliance without uploads says so', async () => {
  const backend = createFakeBackend()
  backend.state.observations = []
  openAsMember('/uploads?tab=all', { backend })

  expect(await screen.findByText('Your alliance has no uploads yet.')).toBeInTheDocument()
})

// ---- Filters ----

const query = () => Object.fromEntries(new URLSearchParams(location.search))
const choose = async (user: UserEvent, filter: string, option: string) => {
  await user.click(await screen.findByRole('combobox', { name: filter }))
  await user.click(screen.getByRole('option', { name: option }))
}

test.each([
  ['City', 'Cape Town', { city: 'Cape Town' }],
  ['Status', 'Failed', { status: 'failed' }],
  ['Cycle', 'This cycle', { cycle: 'current' }],
])('the filter %s reaches the request and the URL', async (filter, option, expected) => {
  const { user, requests } = openAsMember('/uploads?tab=all')
  await rows('All uploads')

  await choose(user, filter, option)

  await waitFor(() => expect(sentQueries(requests)).toEqual([{}, expected]))
  expect(query()).toEqual({ tab: 'all', ...expected })
})

test('filters are combined, apply to every page, and survive a reload', async () => {
  // Long enough after a price reset that all these uploads are from this cycle.
  startAt('2026-12-01T12:30:00Z')
  const backend = backendWithUploads(60)
  for (const o of backend.state.observations.slice(0, 55)) o.status = 'queued'
  const { user, unmount } = openAsMember('/uploads?tab=all', { backend })
  await choose(user, 'Status', 'Waiting')
  await choose(user, 'Cycle', 'This cycle')
  await waitFor(() => expect(query()).toEqual({ tab: 'all', status: 'queued', cycle: 'current' }))
  unmount()

  const { requests } = openAsMember(location.pathname + location.search, { backend })
  expect(await screen.findByRole('combobox', { name: 'Status' })).toHaveTextContent('Waiting')
  expect(screen.getByRole('combobox', { name: 'Cycle' })).toHaveTextContent('This cycle')
  await user.click(await loadMore())

  await waitFor(async () => expect(await rows('All uploads')).toHaveLength(55))
  const filter = { status: 'queued', cycle: 'current' }
  expect(sentQueries(requests)).toEqual([filter, { ...filter, cursor: expect.any(String) }])
})

test('when nothing passes the filters, the list says so, and a filter can be removed', async () => {
  const { user } = openAsMember('/uploads?tab=all&city=Edo')
  expect(await screen.findByText('No uploads match these filters.')).toBeInTheDocument()

  await choose(user, 'City', 'All cities')

  expect(await rows('All uploads')).toHaveLength(SEEDED.length)
  expect(query()).toEqual({ tab: 'all' })
})

test('values in the URL that mean nothing are ignored', async () => {
  const { requests } = openAsMember('/uploads?tab=all&city=Atlantis&status=lost&cycle=last')

  expect(await rows('All uploads')).toHaveLength(SEEDED.length)
  expect(sentQueries(requests)).toEqual([{}])
})

test('Back from another tab brings the filters back', async () => {
  const { user } = openAsMember('/uploads?tab=all&city=Boston')
  expect(await rows('All uploads')).toEqual([BOSTON_MISREAD.file, BOSTON.file, SEED_EARLIER.name])
  await user.click(screen.getByRole('tab', { name: 'My uploads' }))
  expect(location.search).toBe('')

  history.back()

  expect(await rows('All uploads')).toEqual([BOSTON_MISREAD.file, BOSTON.file, SEED_EARLIER.name])
  expect(screen.getByRole('combobox', { name: 'City' })).toHaveTextContent('Boston')
})

// ---- Needs review ----

/** Opens a page as an admin who has been here before. */
function openAsAdmin(url: string, options?: Parameters<typeof renderApp>[1]) {
  storeAlliances({ ...NORTHERN, role: 'admin', token: SEED.adminToken })
  return renderApp(url, options)
}

test('only uploads of this cycle with open disagreements or rejected readings need a review', async () => {
  openAsAdmin('/uploads?tab=review')

  // Not the first screenshot, which only has warnings, nor the one from before the reset with rejected readings.
  expect(await rows('Needs review')).toEqual([RECORDING.file, BOSTON_MISREAD.file])
})

test('an admin has a list of the uploads that need a review, paged like the others', async () => {
  // Long enough after a price reset that the added uploads are from this cycle.
  startAt('2026-12-01T12:30:00Z')
  const backend = backendWithUploads(60)
  const [first] = backend.state.observations
  const rejected = first!.readings.slice(0, 1).map((r) => ({ ...r, rejected: true }))
  for (const o of backend.state.observations.slice(SEED_MEDIA.length, 58)) o.readings = rejected
  const { user, requests } = openAsAdmin('/uploads', { backend })

  await user.click(screen.getByRole('tab', { name: 'Needs review' }))

  expect(await rows('Needs review')).toHaveLength(50)
  expect(query()).toEqual({ tab: 'review' })
  await user.click(await loadMore())
  // Nothing was read in old-50.png.
  await waitFor(async () => expect((await rows('Needs review')).at(-1)).toBe('old-49.png'))
  expect(sentQueries(requests)).toEqual([{ needs_review: 'true' }, { needs_review: 'true', cursor: expect.any(String) }])
})

test('when nothing needs a review, the list says so', async () => {
  const backend = createFakeBackend()
  backend.state.observations = []
  openAsAdmin('/uploads?tab=review', { backend })

  expect(await screen.findByText('Nothing needs a review.')).toBeInTheDocument()
})

test("a member doesn't have the list of uploads that need a review, also not with a link to it", async () => {
  const { requests } = openAsMember('/uploads?tab=review')

  expect(await list('My uploads')).toBeInTheDocument()
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['My uploads', 'All uploads'])
  expect(listRequests(requests)).toEqual([])
})

// ---- Rows ----

const [BOSTON, BOSTON_MISREAD, CAPE_TOWN] = SEED_MEDIA
const RECORDING = SEED_MEDIA[5]
const WITHOUT_KNOWN_SCREEN = SEED_MEDIA[6]
const GERMAN = SEED_MEDIA[7]
const SPANISH = SEED_MEDIA[8]
const row = async (file: string) => within(await list('All uploads')).findByRole('listitem', { name: file })

test('an upload has a badge with its language, or one that says that it has no known screen', async () => {
  openAsMember('/uploads?tab=all')

  expect(within(await row(BOSTON.file)).getByText('English')).toBeInTheDocument()
  expect(within(await row(BOSTON.file)).queryByText('No known screen')).not.toBeInTheDocument()
  expect(within(await row(GERMAN.file)).getByText('German')).toBeInTheDocument()
  expect(within(await row(GERMAN.file)).queryByText('English')).not.toBeInTheDocument()
  expect(within(await row(SPANISH.file)).getByText('Spanish')).toBeInTheDocument()
  expect(within(await row(WITHOUT_KNOWN_SCREEN.file)).getByText('No known screen')).toBeInTheDocument()
  expect(within(await row(WITHOUT_KNOWN_SCREEN.file)).queryByText('English')).not.toBeInTheDocument()
})

test.each(['queued', 'processing', 'failed'] as const)('an upload that is %s has neither of these badges', async (status) => {
  const backend = createFakeBackend()
  // They keep their language and screens, so that only the status can be the reason.
  for (const o of backend.state.observations) o.status = status
  openAsMember('/uploads?tab=all', { backend })

  for (const { file } of [BOSTON, WITHOUT_KNOWN_SCREEN]) {
    expect(within(await row(file)).queryByText('English')).not.toBeInTheDocument()
    expect(within(await row(file)).queryByText('No known screen')).not.toBeInTheDocument()
  }
})

test('the uploads this device has an edit token for are marked as yours', async () => {
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id] }, { token: null, ids: [CAPE_TOWN.id], editable: false })
  openAsMember('/uploads?tab=all')

  expect(await row(BOSTON.file)).toHaveTextContent('Yours')
  for (const { file } of [BOSTON_MISREAD, CAPE_TOWN]) {
    expect(await row(file)).not.toHaveTextContent('Yours')
    expect(await row(file)).not.toHaveTextContent('Editable')
  }

  // Uploaded in another tab.
  act(() => {
    storeUploads({ token: 'uwe_b', ids: [BOSTON_MISREAD.id] })
    window.dispatchEvent(new StorageEvent('storage', { key: 'uw.editTokens' }))
  })
  expect(await row(BOSTON_MISREAD.file)).toHaveTextContent('Yours')
  expect(await row(BOSTON.file)).not.toHaveTextContent('Yours')
})

test("an admin's own uploads are marked as theirs, and every other one as editable", async () => {
  storeUploads({ token: 'uwe_a', ids: [BOSTON.id] })
  openAsAdmin('/uploads?tab=all')

  expect(await row(BOSTON.file)).toHaveTextContent('Yours')
  expect(await row(BOSTON.file)).not.toHaveTextContent('Editable')
  expect(await row(BOSTON_MISREAD.file)).toHaveTextContent('Editable')
})

test('a failed upload of another member gives its reason', async () => {
  const backend = createFakeBackend()
  Object.assign(backend.state.observations[0]!, { status: 'failed', error: 'The image is cut off.' })
  openAsMember('/uploads?tab=all', { backend })

  expect(await within(await row(BOSTON.file)).findByText('The image is cut off.')).toBeInTheDocument()
})

test('an upload cancelled in the list of all uploads is gone from it', async () => {
  const backend = createFakeBackend()
  backend.state.observations[0]!.status = 'queued'
  const { user } = openAsAdmin('/uploads?tab=all', { backend })

  await user.click(within(await row(BOSTON.file)).getByRole('button', { name: `Cancel ${BOSTON.file}` }))
  await user.click(screen.getByRole('button', { name: 'Cancel the upload' }))

  await waitFor(async () => expect(await rows('All uploads')).not.toContain(BOSTON.file))
  expect(await rows('All uploads')).toHaveLength(SEEDED.length - 1)
})

test("this device's uploads are followed in the list of all uploads too", async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user } = openAsMember('/uploads')
  await user.upload(screen.getByLabelText('Screenshots and recordings to upload'), pngFile('a.png'))
  await user.click(screen.getByRole('tab', { name: 'All uploads' }))
  expect(await row('a.png')).toHaveTextContent('Waiting')

  await passSeconds(10)

  await waitFor(async () => expect(await row('a.png')).toHaveTextContent('Done'))
  expect(await row('a.png')).toHaveTextContent('English')
})

test('a recording of this device gets its picture in the list of all uploads once it was read', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user } = openAsMember('/uploads?tab=all')
  await user.upload(screen.getByLabelText('Screenshots and recordings to upload'), mp4File('rec.mp4'))
  expect(await row('rec.mp4')).toHaveTextContent('Waiting')
  expect((await row('rec.mp4')).querySelector('img')).not.toBeInTheDocument()

  await passSeconds(18)

  await waitFor(async () => expect((await row('rec.mp4')).querySelector('img')?.src).toMatch(/\/frames\/2733\?token=/))
})

test('an upload that was read since the list was loaded is not deleted by Cancel', async () => {
  const backend = createFakeBackend()
  backend.state.observations[0]!.status = 'queued'
  const { user, requests } = openAsAdmin('/uploads?tab=all', { backend })
  const cancel = within(await row(BOSTON.file)).getByRole('button', { name: `Cancel ${BOSTON.file}` })
  backend.state.observations[0]!.status = 'done'

  await user.click(cancel)
  await user.click(screen.getByRole('button', { name: 'Cancel the upload' }))

  await waitFor(async () => expect(await row(BOSTON.file)).toHaveTextContent('Done'))
  expect(await row(BOSTON.file)).toHaveTextContent('It was finished before it could be cancelled.')
  expect(within(await row(BOSTON.file)).queryByRole('button')).not.toBeInTheDocument()
  expect(requests.filter((r) => r.method === 'DELETE')).toEqual([])
})

test('files uploaded while the list of all uploads is open appear in it, and the loaded pages stay', async () => {
  const { user } = openAsMember('/uploads?tab=all', { backend: backendWithUploads(120) })
  await user.click(await loadMore())
  await waitFor(async () => expect(await rows('All uploads')).toHaveLength(100))

  await user.upload(screen.getByLabelText('Screenshots and recordings to upload'), pngFile('new.png'))

  expect(await row('new.png')).toHaveTextContent('Waiting')
  expect((await rows('All uploads'))[0]).toBe('new.png')
  expect(await rows('All uploads')).toHaveLength(100)
  await user.click(await loadMore())
  await waitFor(async () => expect(await rows('All uploads')).toHaveLength(121))
})

test('an upload that is finished moves between the open lists: it may need a review now', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user } = openAsAdmin('/uploads?tab=review')
  await rows('Needs review')
  // The second seeded screenshot has rejected readings.
  await user.upload(screen.getByLabelText('Screenshots and recordings to upload'), pngFile(BOSTON_MISREAD.file, 'taken again'))
  const before = await rows('Needs review')

  await passSeconds(10)

  await waitFor(async () => expect(await rows('Needs review')).toHaveLength(before.length + 1))
})

test('the mark follows the role when the admin link is opened in another tab', async () => {
  openAsMember('/uploads?tab=all')
  expect(await row(BOSTON.file)).not.toHaveTextContent('Editable')

  act(() => {
    storeAlliances({ ...NORTHERN, role: 'admin', token: SEED.adminToken })
    window.dispatchEvent(new StorageEvent('storage', { key: 'uw.alliances' }))
  })

  await waitFor(async () => expect(await row(BOSTON.file)).toHaveTextContent('Editable'))
  expect(screen.getByRole('tab', { name: 'Needs review' })).toBeInTheDocument()
})
