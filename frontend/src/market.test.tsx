// The market page: its filters, the CSV download, staying fresh, and where a price comes from.
import { screen, waitFor, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, test, vi } from 'vitest'
import { createFakeBackend } from './fake/backend'
import { SEED, SEED_MEDIA } from './fake/seed'
import { recordDownloads } from './test/downloads'
import { loadImages } from './test/images'
import { openAsMember } from './test/member'
import { renderApp } from './test/renderApp'
import { requestedFiles } from './test/requestedFiles'
import { server } from './test/server'
import { broadcast, setVisible } from './test/tabs'
import { passSeconds, startAt } from './test/time'

afterEach(() => {
  vi.useRealTimers()
})

/** The rows of the price table, as [good, city]. */
const shownPrices = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell').slice(0, 2).map((cell) => cell.textContent))

const loaded = () => screen.findByRole('table')

const query = () => Object.fromEntries(new URLSearchParams(location.search))

// ---- Filters and sort in the URL ----

test('the filters and the sort are kept in the URL, and a reload restores them', async () => {
  const { user, unmount } = openAsMember('/prices')
  await loaded()
  expect(location.search).toBe('')

  await user.type(screen.getByRole('searchbox'), 'pe')
  await user.click(screen.getByRole('combobox', { name: 'City' }))
  await user.click(screen.getByRole('option', { name: 'Boston' }))
  await user.click(screen.getByRole('combobox', { name: 'Good' }))
  await user.click(screen.getByRole('option', { name: 'Pearls' }))
  await user.clear(screen.getByRole('textbox', { name: 'Lowest price %' }))
  await user.type(screen.getByRole('textbox', { name: 'Lowest price %' }), '100{Enter}')
  await user.click(screen.getByRole('button', { name: 'City' }))

  await waitFor(() => expect(query()).toEqual({ q: 'pe', city: 'Boston', item: 'Pearls', pct: '100-110', sort: 'city-asc' }))
  expect(shownPrices()).toEqual([['Pearls', 'Boston']])
  unmount()

  renderApp(location.pathname + location.search)
  await loaded()

  expect(shownPrices()).toEqual([['Pearls', 'Boston']])
  expect(screen.getByRole('searchbox')).toHaveValue('pe')
  expect(screen.getByRole('combobox', { name: 'City' })).toHaveTextContent('Boston')
  expect(screen.getByRole('combobox', { name: 'Good' })).toHaveTextContent('Pearls')
  expect(screen.getByRole('textbox', { name: 'Lowest price %' })).toHaveValue('100')
  expect(screen.getByRole('textbox', { name: 'Highest price %' })).toHaveValue('110')
  expect(screen.getByRole('columnheader', { name: 'City' })).toHaveAttribute('aria-sort', 'ascending')
})

test('removing the filters removes them from the URL', async () => {
  const { user } = openAsMember('/prices?q=x&city=Boston&sort=item-desc')
  await screen.findByText(/^0 of/)

  await user.clear(screen.getByRole('searchbox'))
  await user.click(screen.getByRole('combobox', { name: 'City' }))
  await user.click(screen.getByRole('option', { name: 'All cities' }))

  await waitFor(() => expect(query()).toEqual({ sort: 'item-desc' }))
})

test('typing changes the address once, not with every letter: Safari refuses more than 100 changes in a short time', async () => {
  const { user } = openAsMember('/prices')
  await loaded()
  const changes = vi.spyOn(history, 'replaceState')

  await user.type(screen.getByRole('searchbox'), 'pearls')
  expect(shownPrices().every(([good]) => good === 'Pearls')).toBe(true)

  await waitFor(() => expect(query()).toEqual({ q: 'pearls' }))
  expect(changes.mock.calls.length).toBeLessThan(6)
})

test('the Prices link in the header removes the filters', async () => {
  const { user } = openAsMember('/prices?city=Boston')
  await loaded()
  await user.type(screen.getByRole('searchbox'), 'pearls')

  await user.click(screen.getByRole('link', { name: 'Prices' }))

  expect(screen.getByRole('searchbox')).toHaveValue('')
  expect(screen.getByRole('combobox', { name: 'City' })).toHaveTextContent('All cities')
})

test('a shared link to a city without prices this cycle says so, instead of showing every price', async () => {
  openAsMember('/prices?city=Edo')

  expect(await screen.findByText(/^0 of/)).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'City' })).toHaveTextContent('Edo')
})

test('values in the URL that mean nothing are ignored', async () => {
  openAsMember('/prices?city=Atlantis&item=Moonstone&pct=200-x&sort=colour')
  await loaded()

  const count = shownPrices().length
  expect(screen.getByText(`${count} of ${count} prices`)).toBeInTheDocument()
  expect(screen.getByRole('columnheader', { name: 'Price %' })).toHaveAttribute('aria-sort', 'descending')
})

// ---- CSV ----

test('the prices are saved as a CSV file, requested with the bearer header', async () => {
  const files = recordDownloads()
  const { user, requests } = openAsMember('/prices')
  await loaded()

  await user.click(screen.getByRole('button', { name: 'Download CSV' }))

  await waitFor(() => expect(files).toHaveLength(1))
  expect(files[0]!.name).toMatch(/^market-prices-\d{4}-\d\d-\d\d-\d{4}\.csv$/)
  const lines = (await files[0]!.content.text()).trim().split('\n')
  expect(lines[0]).toMatch(/^city,item,price,price_pct,/)
  expect(lines).toHaveLength(1 + shownPrices().length)

  const request = requests.find((r) => r.url.includes('format=csv'))!
  expect(new URL(request.url).pathname + new URL(request.url).search).toBe('/api/v1/prices?format=csv')
  expect(request.headers.get('Authorization')).toBe(`Bearer ${SEED.memberToken}`)
  for (const link of document.querySelectorAll('a')) expect(link.href).not.toContain(SEED.memberToken)
})

test('a CSV download that fails says so', async () => {
  const files = recordDownloads()
  const { user } = openAsMember('/prices')
  await loaded()
  server.use(http.get('/api/v1/prices', () => HttpResponse.error()))

  await user.click(screen.getByRole('button', { name: 'Download CSV' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('The CSV file could not be downloaded.')
  expect(files).toEqual([])
})

// ---- Staying fresh ----

const pass = (minutes: number) => passSeconds(minutes * 60)

const priceRequests = (requests: Request[]) => requests.filter((r) => new URL(r.url).pathname === '/api/v1/prices').length

test('the prices reload by themselves after the reset, keeping the filters', async () => {
  startAt('2026-12-01T13:50:00Z')
  const { requests } = openAsMember('/prices?city=Boston')
  await loaded()

  await pass(9)
  expect(priceRequests(requests)).toBe(1)
  expect(screen.getByText('next reset in 1 min')).toBeInTheDocument()

  await pass(2)
  expect(await screen.findByText('0 of 0 prices')).toBeInTheDocument()
  expect(priceRequests(requests)).toBe(2)
  expect(screen.getByText('next reset in 2 h 59 min')).toBeInTheDocument()
  expect(query()).toEqual({ city: 'Boston' })
})

test('a device whose clock is ahead of the server does not ask again and again', async () => {
  startAt('2026-12-01T13:50:00Z')
  const backend = createFakeBackend()
  backend.clock.advance(-5 * 60_000)
  const { requests } = openAsMember('/prices', { backend })
  await loaded()

  await pass(12)

  expect(priceRequests(requests)).toBeGreaterThan(1)
  expect(priceRequests(requests)).toBeLessThan(8)
})

test('coming back to the tab reloads prices older than a minute, while the old ones stay on screen', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { requests } = openAsMember('/prices')
  await loaded()

  setVisible(false)
  setVisible(true)
  await pass(0.5)
  expect(priceRequests(requests)).toBe(1)

  setVisible(false)
  await pass(2)
  expect(priceRequests(requests)).toBe(1)
  setVisible(true)
  expect(screen.getByRole('table')).toBeInTheDocument()
  await waitFor(() => expect(priceRequests(requests)).toBe(2))
})

test('an upload that finished reloads the prices, also when another tab followed it', async () => {
  const { requests, backend } = openAsMember('/prices')
  await loaded()
  const before = shownPrices().length
  // The reading that was the only one of its price is gone.
  backend.state.observations = backend.state.observations.slice(0, 2)

  broadcast({ type: 'upload-finished', allianceId: SEED.alliance.id })

  await waitFor(() => expect(shownPrices().length).toBeLessThan(before))
  expect(priceRequests(requests)).toBe(2)
})

test("another alliance's finished upload is no reason to reload", async () => {
  const { requests, user } = openAsMember('/prices')
  await loaded()

  broadcast({ type: 'upload-finished', allianceId: SEED.secondAlliance.id })
  broadcast({ type: 'upload-finished', allianceId: SEED.alliance.id })

  await waitFor(() => expect(priceRequests(requests)).toBe(2))
  await user.type(screen.getByRole('searchbox'), 'pearls')
  expect(priceRequests(requests)).toBe(2)
})

test('a reload that fails leaves prices that are still valid on screen', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { requests } = openAsMember('/prices')
  await loaded()
  server.use(http.get('/api/v1/prices', () => HttpResponse.error()))

  await pass(2)
  setVisible(true)
  await waitFor(() => expect(priceRequests(requests)).toBe(2))
  await pass(0.1)

  expect(screen.getByRole('table')).toBeInTheDocument()
})

test('a reload that fails after the reset takes the old prices away, and can be tried again', async () => {
  startAt('2026-12-01T13:59:00Z')
  const { user } = openAsMember('/prices')
  await loaded()
  server.use(http.get('/api/v1/prices', () => HttpResponse.error(), { once: true }))

  await pass(1.1)
  expect(await screen.findByText('Prices could not be loaded.')).toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('0 of 0 prices')).toBeInTheDocument()
})

test('a reload that fails after the reset is tried again without the user', async () => {
  startAt('2026-12-01T13:59:00Z')
  openAsMember('/prices')
  await loaded()
  server.use(http.get('/api/v1/prices', () => HttpResponse.error(), { once: true }))

  await pass(1.1)
  expect(await screen.findByText('Prices could not be loaded.')).toBeInTheDocument()
  await pass(1)

  expect(await screen.findByText('0 of 0 prices')).toBeInTheDocument()
})

test('an open source follows its price, and closes when the price is gone with the reset', async () => {
  startAt('2026-12-01T13:50:00Z')
  const { user, backend } = openAsMember('/prices')
  const source = await openSource(user, 'Pearls')
  expect(source.getByText('at 813')).toBeInTheDocument()

  // Another upload settles the dispute the other way.
  const misread = backend.state.observations[1]!.readings.find((r) => r.item?.value === 'Pearls')!
  misread.price!.confidence = misread.price_pct!.confidence = 1
  broadcast({ type: 'upload-finished', allianceId: SEED.alliance.id })
  expect(await source.findByText('at 795')).toBeInTheDocument()
  expect(await source.findByText('Agrees with the price')).toBeInTheDocument()
  expect(source.getByRole('link', { name: 'Open upload' })).toHaveAttribute('href', `/uploads/${SECOND.id}?reading=r_05`)

  await pass(11)
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

// ---- The Welcome panel ----

test('once dismissed, the Welcome panel stays dismissed', async () => {
  const { user, unmount } = openAsMember('/prices')
  const welcome = () => screen.queryByRole('complementary', { name: 'How this works' })
  expect(welcome()).toBeInTheDocument()

  await user.click(within(welcome()!).getByRole('button', { name: 'Dismiss' }))
  expect(welcome()).not.toBeInTheDocument()
  unmount()

  renderApp('/prices')
  await loaded()
  expect(welcome()).not.toBeInTheDocument()
})

// ---- Where a price comes from ----

/** The seeded uploads of Boston. The second one misreads Pearls: 795 at 106 % instead of 813 at 108 %. */
const [FIRST, SECOND] = [SEED_MEDIA[0], SEED_MEDIA[1]]

/** Opens the source of the only price of a good in Boston. */
async function openSource(user: UserEvent, good: string) {
  await user.click(within(await screen.findByRole('row', { name: new RegExp(`^${good} Boston`) })).getByRole('button', { name: /reading/ }))
  return within(await screen.findByRole('dialog', { name: `${good} in Boston` }))
}

/** The IDs of the uploads the app has loaded. */
const loadedUploads = (requests: Request[]) =>
  requests.flatMap((r) => new URL(r.url).pathname.match(/^\/api\/v1\/observations\/(\w+)$/)?.[1] ?? [])

test('a price without a known stock says so, in the list and in its source', async () => {
  const backend = createFakeBackend()
  for (const { readings } of backend.state.observations) {
    for (const reading of readings) if (reading.item?.value === 'Diamonds') reading.stock = null
  }
  const { user } = openAsMember('/prices', { backend })

  expect(await screen.findByRole('row', { name: /^Diamonds Boston/ })).toHaveTextContent('stock unknown')
  expect((await openSource(user, 'Diamonds')).getByText('stock unknown')).toBeInTheDocument()
})

test('"Open upload" leads to the upload, with the reading selected', async () => {
  const { user } = openAsMember('/prices')
  const source = await openSource(user, 'Diamonds')

  await user.click(await source.findByRole('link', { name: 'Open upload' }))

  expect(location.pathname).toBe(`/uploads/${FIRST.id}`)
  expect(location.search).toBe('?reading=r_01')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a reading added by hand has no frame, but its values and its upload', async () => {
  const backend = createFakeBackend()
  const reading = backend.state.observations[0]!.readings[0]!
  Object.assign(reading, { locations: [], screen: null, edited_by: 'uploader', edited_at: new Date().toISOString() })
  const { user } = openAsMember('/prices', { backend })

  const source = await openSource(user, 'Diamonds')

  expect(await source.findByText('This reading was added by hand, so there is no picture of it.')).toBeInTheDocument()
  expect(source.getByRole('row', { name: /^Price 1,222/ })).toBeInTheDocument()
  expect(source.getByRole('link', { name: 'Open upload' })).toHaveAttribute('href', `/uploads/${FIRST.id}?reading=r_01`)
})

test('a price from a recording shows the picture of its frame, without loading the recording', async () => {
  loadImages()
  const { user, requests } = openAsMember('/prices?city=Basrah')
  await user.click(within(await screen.findByRole('row', { name: /^Diamonds Basrah/ })).getByRole('button', { name: /reading/ }))

  const source = within(await screen.findByRole('dialog', { name: 'Diamonds in Basrah' }))
  const picture = await source.findByRole('img', { name: 'Source with the reading marked' })
  expect(requestedFiles(requests)).toEqual(['frames/11500'])
  const address = new URL(picture.querySelector('image')!.getAttribute('href')!)
  expect(address.pathname).toBe(`/api/v1/observations/${SEED_MEDIA[5].id}/frames/11500`)
  expect(address.searchParams.get('token')).toBe(SEED.memberToken)
})

test.each([
  ['the first of its frames', true, '0:02.7', 'frames/2733'],
  ['the first frame that its values were read on', false, '0:30.5', 'frames/30500'],
])('a price from a recording shows %s, and names its time', async (_, matches, time, file) => {
  loadImages()
  const backend = createFakeBackend()
  // Alcohol is on two frames.
  backend.state.observations[5]!.readings.find((r) => r.id === 'r_002')!.locations[0]!.matches = matches
  const { user, requests } = openAsMember('/prices?city=Basrah', { backend })
  await user.click(within(await screen.findByRole('row', { name: /^Alcohol Basrah/ })).getByRole('button', { name: /reading/ }))

  const source = within(await screen.findByRole('dialog', { name: 'Alcohol in Basrah' }))
  expect(await source.findByRole('img', { name: 'Source with the reading marked' })).toBeInTheDocument()
  expect(source.getByText(new RegExp(` · frame at ${time}$`))).toBeInTheDocument()
  expect(requestedFiles(requests)).toEqual([file])
})

test('the source of a price has dashed outlines too, for the goods whose values are from another frame', async () => {
  loadImages()
  const { user } = openAsMember('/prices?city=Basrah')
  await user.click(within(await screen.findByRole('row', { name: /^Alcohol Basrah/ })).getByRole('button', { name: /reading/ }))

  const source = within(await screen.findByRole('dialog', { name: 'Alcohol in Basrah' }))
  const picture = await source.findByRole('img', { name: 'Source with the reading marked' })
  // Carpets.
  expect(picture.querySelectorAll('rect[data-dashed]')).toHaveLength(1)
  expect(picture.querySelectorAll('rect')).toHaveLength(12)
  expect(source.queryByRole('button', { name: /^Read at/ })).not.toBeInTheDocument()
})

test('a price from a recording whose picture is missing says so, and keeps its values', async () => {
  loadImages()
  const backend = createFakeBackend()
  backend.state.observations[5]!.pictureTimes = []
  const { user } = openAsMember('/prices?city=Basrah', { backend })
  await user.click(within(await screen.findByRole('row', { name: /^Diamonds Basrah/ })).getByRole('button', { name: /reading/ }))

  const source = within(await screen.findByRole('dialog', { name: 'Diamonds in Basrah' }))
  expect(await source.findByText('The picture is not available.')).toBeInTheDocument()
  expect(source.getByRole('row', { name: /^Price / })).toBeInTheDocument()
})

test('a disputed price shows all of its readings, loading an upload only when it is expanded', async () => {
  loadImages()
  const { user, requests } = openAsMember('/prices')
  const source = await openSource(user, 'Pearls')
  await user.click(source.getByRole('tab', { name: 'All readings (2)' }))

  // The newest upload comes first.
  const uploads = await source.findAllByRole('button', { expanded: false, name: /Screenshot_/ })
  expect(uploads.map((u) => u.textContent)).toEqual([
    expect.stringContaining(SECOND.file),
    expect.stringContaining(FIRST.file),
  ])
  const list = requests.find((r) => new URL(r.url).pathname === '/api/v1/observations')!
  expect(Object.fromEntries(new URL(list.url).searchParams)).toMatchObject({ city: 'Boston', item: 'Pearls', cycle: 'current' })
  expect(loadedUploads(requests)).not.toContain(SECOND.id)

  await user.click(uploads[0]!)

  const disagreeing = within(await source.findByRole('region', { name: `Readings in ${SECOND.file}` }))
  expect(await disagreeing.findByRole('heading', { name: '106% at 795' })).toBeInTheDocument()
  expect(disagreeing.getByText('Disagrees with the price')).toBeInTheDocument()
  expect(await disagreeing.findByRole('img', { name: 'Source with the reading marked' })).toBeInTheDocument()
  expect(disagreeing.getByRole('link', { name: 'Open upload' })).toHaveAttribute('href', `/uploads/${SECOND.id}?reading=r_05`)

  await user.click(uploads[1]!)
  const agreeing = within(await source.findByRole('region', { name: `Readings in ${FIRST.file}` }))
  expect(await agreeing.findByRole('heading', { name: '108% at 813' })).toBeInTheDocument()
  expect(agreeing.getByText('Agrees with the price')).toBeInTheDocument()

  await user.click(uploads[0]!)
  expect(source.queryByRole('region', { name: `Readings in ${SECOND.file}` })).not.toBeInTheDocument()
})

test('a disputed price that somebody corrected or confirmed is called checked, in the list and in its source', async () => {
  const backend = createFakeBackend()
  const pearls = backend.state.observations[1]!.readings.find((r) => r.item?.value === 'Pearls')!
  Object.assign(pearls, { edited_by: 'uploader', edited_at: new Date().toISOString() })
  const { user } = openAsMember('/prices', { backend })

  const row = within(await screen.findByRole('row', { name: /^Pearls Boston/ }))
  await user.hover(row.getByText('Checked'))
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Checked by the uploader; a checked price wins over OCR.')

  const source = await openSource(user, 'Pearls')
  expect(source.getByText('Checked')).toBeInTheDocument()
  expect(source.getByText(/some disagree\. The checked value wins\.$/)).toBeInTheDocument()
})

test('a rejected reading of a disputed price is listed with its reason', async () => {
  const backend = createFakeBackend()
  const pearls = backend.state.observations[1]!.readings.find((r) => r.item?.value === 'Pearls')!
  backend.state.observations[1]!.readings.push({ ...structuredClone(pearls), id: 'r_99', rejected: true, reason: 'implausible' })
  const { user } = openAsMember('/prices', { backend })
  const source = await openSource(user, 'Pearls')
  await user.click(source.getByRole('tab', { name: 'All readings (2)' }))

  await user.click(await source.findByRole('button', { name: new RegExp(SECOND.file) }))

  expect(await source.findByText('Rejected: implausible values')).toBeInTheDocument()
  expect(source.getByText('Disagrees with the price')).toBeInTheDocument()
  expect(source.getByText(/Rejected and incomplete readings are listed too, but not counted/)).toBeInTheDocument()
})

test('an upload with the city and the good, but not together, says that it has no reading of the price', async () => {
  const backend = createFakeBackend()
  // Cape Town's screenshot, with one reading of Boston: the list finds it for Pearls in Boston.
  const [other] = backend.state.observations[2]!.readings
  Object.assign(other!, { city: { ...other!.city, value: 'Boston' }, item: { ...other!.item, value: 'Tin' } })
  Object.assign(backend.state.observations[2]!.readings[1]!.item!, { value: 'Pearls' })
  const { user } = openAsMember('/prices', { backend })
  const source = await openSource(user, 'Pearls')
  await user.click(source.getByRole('tab', { name: 'All readings (2)' }))

  await user.click(await source.findByRole('button', { name: new RegExp(SEED_MEDIA[2].file) }))

  expect(await source.findByText('No reading of Pearls in Boston in this upload.')).toBeInTheDocument()
})

test('a price nobody disputes has no "All readings" tab', async () => {
  const { user } = openAsMember('/prices')
  const source = await openSource(user, 'Agate')
  await source.findByRole('link', { name: 'Open upload' })

  expect(source.queryByRole('tab', { name: /All readings/ })).not.toBeInTheDocument()
})
