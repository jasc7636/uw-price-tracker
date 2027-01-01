// The tab "Needs review" of the uploads page with its number: of all uploads for an admin, and of their own for a member.
import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, test, vi } from 'vitest'
import { createFakeBackend, type FakeBackend } from './fake/backend'
import { SEED, SEED_MEDIA } from './fake/seed'
import { pngFile } from './test/files'
import { openAsAdmin, openAsMember, SOUTHERN } from './test/member'
import { server } from './test/server'
import { isForReview, listRequests, reviewRequests, storeUploads } from './test/storedUploads'
import { broadcast } from './test/tabs'
import { passSeconds, startAt } from './test/time'
import { holdAnswer, picker } from './test/uploading'

afterEach(() => {
  vi.useRealTimers()
})

/** The first one has only warnings. The second has a disagreement and rejected readings, the recording only rejected ones. */
const [BOSTON, BOSTON_MISREAD] = SEED_MEDIA
const RECORDING = SEED_MEDIA[5]
/** Long enough after a price reset that uploads from some minutes ago are from this cycle. */
const MIDDAY = '2026-12-01T12:30:00Z'
const EDIT_TOKEN = 'uwe_mine'

/** The tab, by the whole name that a screen reader gets. */
const tab = (name: string) => screen.findByRole('tab', { name })
const withoutNumber = 'Needs review'
const withNumber = (words: string) => `Needs review (${words})`
/** The names of all tabs. */
const tabNames = () => screen.getAllByRole('tab').map((t) => t.textContent)
const list = () => screen.findByRole('tabpanel', { name: /^Needs review/ })
/** The file names of the list's rows, once it has any. */
const rows = async () => (await within(await list()).findAllByRole('listitem')).map((row) => within(row).getByRole('link').textContent)
/** What was asked for to get the uploads that need a review. */
const asked = (requests: Request[]) => reviewRequests(requests).map((r) => new URL(r.url).searchParams)
/** Waits until the uploads that need a review were asked for, and the page has the answer. */
async function answered(requests: Request[], times = 1) {
  await waitFor(() => expect(asked(requests)).toHaveLength(times))
  await new Promise((resolve) => setTimeout(resolve, 50))
}
/** From now on, the uploads that need a review can't be loaded. */
const failFromNow = () => server.use(http.get('/api/v1/observations', ({ request }) => (isForReview(request) ? HttpResponse.error() : undefined)))

/** Makes this device the uploader of these uploads. */
function own(backend: FakeBackend, ...ids: string[]) {
  storeUploads({ token: EDIT_TOKEN, ids })
  backend.state.tokens.set(EDIT_TOKEN, { allianceId: SEED.alliance.id, role: 'edit', covers: ids })
}

/** A backend with exactly this many uploads that need a review: shot-1.png is the newest. */
function backendWithOpenUploads(count: number) {
  const backend = createFakeBackend()
  const template = backend.state.observations[1]!
  const readings = template.readings.filter((r) => r.rejected).slice(0, 1)
  backend.state.observations = Array.from({ length: count }, (_, i) => {
    const time = new Date(Date.parse(template.uploaded_at) - i * 1000).toISOString()
    return { ...template, id: `01JE${String(i + 1).padStart(22, '0')}`, file_name: `shot-${i + 1}.png`, uploaded_at: time, captured_at: time, readings }
  })
  return backend
}

/** A backend whose second screenshot needs a review only for its disagreement about Pearls. */
function backendWithOneDisagreement() {
  const backend = createFakeBackend()
  const misread = backend.state.observations[1]!
  misread.readings = misread.readings.filter((r) => !r.rejected)
  return backend
}

// ---- Who sees what ----

test('an admin has the tab, as the last one, with the number of all uploads that need a review', async () => {
  const { user, requests } = openAsAdmin('/uploads')

  const needsReview = await tab(withNumber('2 uploads need review'))
  expect(screen.getAllByRole('tab').at(-1)).toBe(needsReview)
  expect(within(needsReview).getByText('2')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Uploads' })).toHaveTextContent(/^Uploads$/)
  await user.click(needsReview)

  // Not the first screenshot, which only has warnings, nor the one from before the reset with rejected readings.
  expect(await rows()).toEqual([RECORDING.file, BOSTON_MISREAD.file])
  expect(asked(requests).flatMap((params) => params.getAll('id'))).toEqual([])
})

test('a member has the tab for their own uploads', async () => {
  const backend = createFakeBackend()
  own(backend, BOSTON.id, BOSTON_MISREAD.id)
  const { user } = openAsMember('/uploads', { backend })

  await user.click(await tab(withNumber('1 upload needs review')))

  expect(await rows()).toEqual([BOSTON_MISREAD.file])
  expect(location.search).toBe('?tab=review')
})

test("a member doesn't have the tab when only uploads that others made need a review", async () => {
  // One that needs none, and one that this device tried to upload too, but can't edit.
  storeUploads({ token: EDIT_TOKEN, ids: [BOSTON.id] }, { token: null, ids: [RECORDING.id], editable: false })
  const { requests } = openAsMember('/uploads')

  await answered(requests)

  expect(tabNames()).toEqual(['My uploads', 'All uploads'])
  expect(asked(requests).flatMap((params) => params.getAll('id'))).toEqual([BOSTON.id])
})

test('uploads that a member made in another alliance are left out', async () => {
  storeUploads({ token: EDIT_TOKEN, ids: [BOSTON.id] }, { token: 'uwe_other', ids: [BOSTON_MISREAD.id], allianceId: SOUTHERN.allianceId })
  const { requests } = openAsMember('/uploads')

  await answered(requests)

  expect(asked(requests).flatMap((params) => params.getAll('id'))).toEqual([BOSTON.id])
  expect(tabNames()).toEqual(['My uploads', 'All uploads'])
})

test('a member with more uploads than one request may ask for gets all that need a review, newest first', async () => {
  const backend = createFakeBackend()
  const earlier = Array.from({ length: 200 }, (_, i) => `01JD${String(i).padStart(22, '0')}`)
  own(backend, BOSTON_MISREAD.id, ...earlier, RECORDING.id)
  const { user, requests } = openAsMember('/uploads', { backend })

  await user.click(await tab(withNumber('2 uploads need review')))

  expect(await rows()).toEqual([RECORDING.file, BOSTON_MISREAD.file])
  expect(asked(requests).slice(0, 2).map((params) => [params.getAll('id').length, params.get('limit')])).toEqual([[200, '200'], [2, '200']])
})

test('without anything to review there is no tab', async () => {
  const backend = createFakeBackend()
  backend.state.observations = []
  const { requests } = openAsAdmin('/uploads', { backend })

  await answered(requests)

  expect(tabNames()).toEqual(['My uploads', 'All uploads'])
})

// ---- The number ----

test.each([
  [99, '99', '99 uploads need review'],
  [100, '99+', 'more than 99 uploads need review'],
])('for %i uploads, the number is %s', async (count, shown, words) => {
  startAt(MIDDAY)
  openAsAdmin('/uploads', { backend: backendWithOpenUploads(count) })

  expect(within(await tab(withNumber(words))).getByText(shown)).toBeInTheDocument()
})

test('above 99, an admin loads the list page by page', async () => {
  startAt(MIDDAY)
  const { user } = openAsAdmin('/uploads?tab=review', { backend: backendWithOpenUploads(103) })
  expect(await rows()).toHaveLength(100)

  await user.click(screen.getByRole('button', { name: 'Load more' }))

  await waitFor(async () => expect((await rows()).at(-1)).toBe('shot-103.png'))
  expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  expect(await tab(withNumber('more than 99 uploads need review'))).toBeInTheDocument()
})

test('above 99, a member has all of them in the list', async () => {
  startAt(MIDDAY)
  const backend = backendWithOpenUploads(103)
  own(backend, ...backend.state.observations.map((o) => o.id))
  openAsMember('/uploads?tab=review', { backend })

  expect(await tab(withNumber('more than 99 uploads need review'))).toBeInTheDocument()
  expect(await rows()).toHaveLength(103)
})

// ---- When it changes ----

test('the last entry is corrected while the tab is open: the tab stays until another one is opened', async () => {
  const backend = backendWithOneDisagreement()
  own(backend, BOSTON_MISREAD.id)
  const { user } = openAsMember('/uploads?tab=review', { backend })
  await tab(withNumber('1 upload needs review'))

  await user.click(await screen.findByRole('link', { name: BOSTON_MISREAD.file }))
  const pearls = async () => within(await screen.findByRole('listitem', { name: 'Pearls in Boston' }))
  await user.click((await pearls()).getByRole('button', { name: 'Edit reading' }))
  const price = (await pearls()).getByLabelText('Price')
  await user.clear(price)
  await user.type(price, '813')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Changes' })).not.toBeInTheDocument())
  history.back()

  expect(await screen.findByText('Nothing needs a review.')).toBeInTheDocument()
  expect(await tab(withoutNumber)).toHaveAttribute('aria-selected', 'true')
  await user.click(await tab('My uploads'))
  await waitFor(() => expect(tabNames()).toEqual(['My uploads', 'All uploads']))
})

test('once a member confirmed their reading, the upload with the other price needs a review instead', async () => {
  const backend = backendWithOneDisagreement()
  own(backend, BOSTON.id, BOSTON_MISREAD.id, RECORDING.id)
  // The recording is settled, so that the number is only about Pearls.
  for (const r of backend.state.observations[5]!.readings) r.edited_by = 'uploader'
  const { user } = openAsMember('/uploads?tab=review', { backend })
  await tab(withNumber('1 upload needs review'))
  expect(await rows()).toEqual([BOSTON_MISREAD.file])

  await user.click(screen.getByRole('link', { name: BOSTON_MISREAD.file }))
  const pearls = async () => within(await screen.findByRole('listitem', { name: 'Pearls in Boston' }))
  await user.click((await pearls()).getByRole('button', { name: 'Edit reading' }))
  await user.click((await pearls()).getByRole('button', { name: 'Confirm values' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await (await pearls()).findByText('Checked by uploader')).toBeInTheDocument()
  history.back()

  await waitFor(async () => expect(await rows()).toEqual([BOSTON.file]))
  expect(await tab(withNumber('1 upload needs review'))).toBeInTheDocument()
})

test('a correction in another browser tab changes the number and the list here', async () => {
  const backend = createFakeBackend()
  own(backend, BOSTON_MISREAD.id, RECORDING.id)
  openAsMember('/uploads?tab=review', { backend })
  await tab(withNumber('2 uploads need review'))

  const settle = (id: string) => {
    for (const r of backend.state.observations.find((o) => o.id === id)!.readings) r.edited_by = 'uploader'
    broadcast({ type: 'upload-changed', allianceId: SEED.alliance.id })
  }
  settle(RECORDING.id)
  expect(await tab(withNumber('1 upload needs review'))).toBeInTheDocument()
  expect(await rows()).toEqual([BOSTON_MISREAD.file])

  settle(BOSTON_MISREAD.id)
  expect(await screen.findByText('Nothing needs a review.')).toBeInTheDocument()
  expect(await tab(withoutNumber)).toBeInTheDocument()
})

test('a correction that is saved only after the user went on to the lists changes the number', async () => {
  const backend = backendWithOneDisagreement()
  own(backend, BOSTON_MISREAD.id, RECORDING.id)
  const { user } = openAsMember(`/uploads/${BOSTON_MISREAD.id}`, { backend })
  const { held, answer } = holdAnswer()
  server.use(http.patch('/api/v1/observations/:id', () => held))
  const pearls = within(await screen.findByRole('listitem', { name: 'Pearls in Boston' }))
  await user.click(pearls.getByRole('button', { name: 'Delete reading' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await user.click(screen.getByRole('link', { name: 'Uploads' }))
  await user.click(await screen.findByRole('button', { name: 'Leave' }))
  await tab(withNumber('2 uploads need review'))

  answer()

  expect(await tab(withNumber('1 upload needs review'))).toBeInTheDocument()
})

test('the number is there once an upload of this device was read', async () => {
  startAt(MIDDAY)
  const { user } = openAsMember('/uploads')
  // It gets the readings of the seeded screenshot with that name.
  await user.upload(picker(), pngFile(BOSTON_MISREAD.file, 'taken again'))
  await screen.findByRole('listitem', { name: BOSTON_MISREAD.file })
  expect(tabNames()).toEqual(['My uploads', 'All uploads'])

  await passSeconds(10)

  expect(await tab(withNumber('1 upload needs review'))).toBeInTheDocument()
})

test('an upload of this device that was read appears in the open list', async () => {
  startAt(MIDDAY)
  const { user } = openAsAdmin('/uploads?tab=review')
  await tab(withNumber('2 uploads need review'))
  await user.upload(picker(), pngFile(BOSTON_MISREAD.file, 'taken again'))

  await passSeconds(10)

  expect(await tab(withNumber('3 uploads need review'))).toBeInTheDocument()
  expect(await rows()).toEqual([BOSTON_MISREAD.file, RECORDING.file, BOSTON_MISREAD.file])
})

test('deleting an upload in a list asks for the number again', async () => {
  const backend = createFakeBackend()
  Object.assign(backend.state.observations[0]!, { status: 'queued', readings: [] })
  const { user } = openAsAdmin('/uploads?tab=all', { backend })
  await tab(withNumber('2 uploads need review'))
  // Meanwhile, somebody else has dealt with the recording.
  for (const r of backend.state.observations[5]!.readings) r.edited_by = 'uploader'

  await user.click(await screen.findByRole('button', { name: `Cancel ${BOSTON.file}` }))
  await user.click(screen.getByRole('button', { name: 'Cancel the upload' }))

  expect(await tab(withNumber('1 upload needs review'))).toBeInTheDocument()
})

test('the list is up to date when the tab is opened', async () => {
  const backend = createFakeBackend()
  const { user } = openAsAdmin('/uploads', { backend })
  const needsReview = await tab(withNumber('2 uploads need review'))
  for (const r of backend.state.observations[5]!.readings) r.edited_by = 'uploader'

  await user.click(needsReview)

  expect(await tab(withNumber('1 upload needs review'))).toBeInTheDocument()
  expect(await rows()).toEqual([BOSTON_MISREAD.file])
})

test.each(['/uploads', '/uploads?tab=review'])('when the price cycle ends with %s open, nothing needs a review any more', async (url) => {
  startAt('2026-12-01T13:58:00Z')
  openAsAdmin(url)
  await tab(withNumber('2 uploads need review'))

  await passSeconds(110)
  expect(await tab(withNumber('2 uploads need review'))).toBeInTheDocument()
  await passSeconds(15)

  if (url === '/uploads') return waitFor(() => expect(tabNames()).toEqual(['My uploads', 'All uploads']))
  expect(await screen.findByText('Nothing needs a review.')).toBeInTheDocument()
  expect(await tab(withoutNumber)).toBeInTheDocument()
})

test('also when the clock of this device is ahead of the server at the end of the cycle', async () => {
  startAt('2026-12-01T13:58:00Z')
  const backend = createFakeBackend()
  openAsAdmin('/uploads', { backend })
  await tab(withNumber('2 uploads need review'))
  backend.clock.advance(-20_000)

  await passSeconds(125)
  expect(await tab(withNumber('2 uploads need review'))).toBeInTheDocument()
  await passSeconds(30)

  await waitFor(() => expect(tabNames()).toEqual(['My uploads', 'All uploads']))
})

// ---- Addresses and failures ----

test('an address with the tab opens it for a member, also with nothing to review', async () => {
  const { requests } = openAsMember('/uploads?tab=review')

  expect(await screen.findByText('Nothing needs a review.')).toBeInTheDocument()
  expect(await tab(withoutNumber)).toHaveAttribute('aria-selected', 'true')
  expect(tabNames()).toEqual(['My uploads', 'All uploads', 'Needs review'])
  // Without uploads of their own, there is nothing to ask for.
  expect([...listRequests(requests), ...reviewRequests(requests)]).toEqual([])
})

test('when the number can not be fetched, nothing is said about it, and the other lists work', async () => {
  const backend = createFakeBackend()
  own(backend, BOSTON.id)
  const app = openAsMember('/uploads', { backend })
  failFromNow()
  await answered(app.requests)

  expect(await screen.findByRole('listitem', { name: BOSTON.file })).toBeInTheDocument()
  await app.user.click(await tab('All uploads'))
  expect(await screen.findByRole('listitem', { name: RECORDING.file })).toBeInTheDocument()
  expect(tabNames()).toEqual(['My uploads', 'All uploads'])
  expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument()
})

test('when it can not be fetched again, the number, the rows and the words stay', async () => {
  const backend = createFakeBackend()
  const { requests } = openAsAdmin('/uploads?tab=review', { backend })
  await tab(withNumber('2 uploads need review'))
  failFromNow()
  broadcast({ type: 'upload-changed', allianceId: SEED.alliance.id })
  await answered(requests, 2)
  expect(await tab(withNumber('2 uploads need review'))).toBeInTheDocument()
  expect(await rows()).toHaveLength(2)

  server.resetHandlers(...backend.handlers)
  backend.state.observations = []
  broadcast({ type: 'upload-changed', allianceId: SEED.alliance.id })
  expect(await screen.findByText('Nothing needs a review.')).toBeInTheDocument()
  failFromNow()
  broadcast({ type: 'upload-changed', allianceId: SEED.alliance.id })
  await answered(requests, 4)
  expect(screen.getByText('Nothing needs a review.')).toBeInTheDocument()
})

test('the open list says when it could not be loaded, and can be tried again', async () => {
  const backend = createFakeBackend()
  backend.handlers.unshift(http.get('/api/v1/observations', () => HttpResponse.error(), { once: true }))
  const { user } = openAsAdmin('/uploads?tab=review', { backend })

  expect(await within(await list()).findByText('The uploads could not be loaded.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Try again' }))

  expect(await rows()).toHaveLength(2)
  expect(await tab(withNumber('2 uploads need review'))).toBeInTheDocument()
})
