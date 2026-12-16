// Starting an alliance, and the page of the active one.
import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, test, vi } from 'vitest'
import { createFakeBackend } from './fake/backend'
import { SEED, SEED_MEDIA } from './fake/seed'
import { setMarket } from './test/market'
import { NORTHERN, openAsMember, SOUTHERN } from './test/member'
import { renderApp } from './test/renderApp'
import { storeAlliances, stored } from './test/storedAlliances'
import { storeUploads } from './test/storedUploads'
import { startAt } from './test/time'

afterEach(() => {
  vi.useRealTimers()
})

const creations = (requests: Request[]) => requests.filter((r) => r.method === 'POST')
const link = (name: string) => screen.findByRole<HTMLInputElement>('textbox', { name })

/** Fills in the form on /new and sends it. */
async function start(user: ReturnType<typeof renderApp>['user'], name: string) {
  const field = await screen.findByRole('textbox', { name: 'Alliance name' })
  await user.clear(field)
  if (name) await user.type(field, name)
  await user.click(screen.getByRole('button', { name: 'Start the alliance' }))
}

// ---- Starting an alliance ----

test('starting an alliance stores its admin link, shows both links, and continues to the prices', async () => {
  storeAlliances(NORTHERN)
  const { user, requests } = renderApp('/new')

  await start(user, '  Eastern Winds ')

  const memberLink = (await link('Member link')).value
  const adminLink = (await link('Admin link')).value
  expect(memberLink).toMatch(/#uwm_/)
  expect(adminLink).toMatch(/#uwa_/)
  expect(screen.getByRole('alert')).toHaveTextContent('The admin link is shown only now')

  const [creation] = creations(requests)
  expect(new URL(creation!.url).pathname).toBe('/api/v1/alliances')
  expect(creation!.headers.has('Authorization')).toBe(false)
  expect(await creation!.json()).toEqual({ name: 'Eastern Winds' })

  const added = { allianceId: expect.any(String), name: 'Eastern Winds', role: 'admin', token: adminLink.split('#')[1], invalid: false }
  expect(stored().alliances).toEqual([NORTHERN, added])
  expect(stored().active).toBe(stored().alliances[1]!.allianceId)

  await user.click(screen.getByRole('link', { name: 'Continue' }))
  expect(location.pathname).toBe('/prices')
  expect(await screen.findByText('0 of 0 prices')).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Alliance' })).toHaveTextContent('Eastern Winds')
})

test.each([
  ['no name', ''],
  ['a blank name', '   '],
  ['a name of 65 characters', 'x'.repeat(65)],
])('%s is refused without asking the server', async (_, name) => {
  const { user, requests } = renderApp('/new')

  await start(user, name)

  const field = screen.getByRole('textbox', { name: 'Alliance name' })
  expect(field).toBeInvalid()
  expect(field).toHaveAccessibleDescription('Enter a name of 1 to 64 characters.')
  expect(requests).toEqual([])
})

test('a name of 64 characters is taken, however long they are in memory', async () => {
  const { user, requests } = renderApp('/new')

  await user.click(await screen.findByRole('textbox', { name: 'Alliance name' }))
  await user.paste('🌊'.repeat(64))
  await user.click(screen.getByRole('button', { name: 'Start the alliance' }))

  expect(await link('Admin link')).toBeInTheDocument()
  expect(creations(requests)).toHaveLength(1)
})

test.each([
  ['a 422', 422, { errors: [{ pointer: '/name', detail: 'must not be rude' }] }, 'must not be rude'],
  ['a 400 without field errors', 400, { detail: 'The name is odd.' }, 'The name is odd.'],
])("%s shows the server's reason on the name", async (_, status, body, reason) => {
  const backend = createFakeBackend()
  backend.handlers.unshift(
    http.post('/api/v1/alliances', () =>
      HttpResponse.json({ type: '/problems/validation', title: 'Error', status, ...body }, { status, headers: { 'Content-Type': 'application/problem+json' } }),
    ),
  )
  const { user } = renderApp('/new', { backend })

  await start(user, 'Eastern Winds')

  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Alliance name' })).toHaveAccessibleDescription(reason))
  expect(stored().alliances).toEqual([])
})

test('after too many alliances, the form says when to try again', async () => {
  startAt('2026-12-01T12:30:20Z')
  const backend = createFakeBackend()
  backend.state.limits.alliancesPerHour = 1
  backend.state.creations = [Date.parse('2026-12-01T12:00:00Z')]
  const { user } = renderApp('/new', { backend })

  await start(user, 'Eastern Winds')

  // Possible from 13:00:00 on, by the browser's clock.
  const at = new Date('2026-12-01T13:00:00Z').toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  expect(await screen.findByRole('alert')).toHaveTextContent(`Too many alliances were started from your network. Try again at ${at}.`)
  expect(stored().alliances).toEqual([])

  vi.setSystemTime('2026-12-01T13:00:01Z')
  await user.click(screen.getByRole('button', { name: 'Start the alliance' }))
  expect(await link('Admin link')).toBeInTheDocument()
  expect(stored().alliances).toHaveLength(1)
})

test('when the server cannot be reached, the form says so and keeps the name', async () => {
  const backend = createFakeBackend()
  backend.handlers.unshift(http.post('/api/v1/alliances', () => HttpResponse.error(), { once: true }))
  const { user } = renderApp('/new', { backend })

  await start(user, 'Eastern Winds')
  expect(await screen.findByRole('alert')).toHaveTextContent('No answer came from the server. Make sure you are online, then try again.')

  await user.click(screen.getByRole('button', { name: 'Start the alliance' }))
  expect(await link('Admin link')).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'Eastern Winds is ready' })).toBeInTheDocument()
})

test('when the new alliance cannot be stored on the device, its links are shown all the same', async () => {
  const { user } = renderApp('/new')
  await screen.findByRole('textbox', { name: 'Alliance name' })
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })

  await start(user, 'Eastern Winds')

  expect((await link('Admin link')).value).toMatch(/#uwa_/)
  expect(await link('Member link')).toBeInTheDocument()
  expect(screen.getByText(/could not be stored on this device/)).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Continue' })).not.toBeInTheDocument()
  full.mockRestore()
})

test('an alliance that is ready only after the user left the page is stored, but not switched to', async () => {
  storeAlliances(NORTHERN)
  let answer = () => {}
  const held = new Promise<void>((resolve) => {
    answer = resolve
  })
  const backend = createFakeBackend()
  // Answers nothing itself: the backend does, once it is let go.
  backend.handlers.unshift(http.post('/api/v1/alliances', () => held))
  const { user } = renderApp('/new', { backend })
  await start(user, 'Eastern Winds')
  await user.click(screen.getByRole('link', { name: 'Alliance' }))
  await link('Member link')

  answer()

  expect(await screen.findByRole('button', { name: 'Switch to Eastern Winds' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'Northern Traders' })).toBeInTheDocument()
  expect(stored()).toEqual({ alliances: [NORTHERN, expect.objectContaining({ name: 'Eastern Winds', role: 'admin' })], active: NORTHERN.allianceId })
})

// ---- Copying and sharing a link ----

/** Gives the browser a share sheet. Returns what it was opened with. */
function withShareSheet(share = vi.fn<(data: ShareData) => Promise<void>>(async () => {})) {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
  return share
}
afterEach(() => {
  Reflect.deleteProperty(navigator, 'share')
})

test('both new links can be copied, and only the member link can be shared', async () => {
  const share = withShareSheet()
  const { user } = renderApp('/new')
  await start(user, 'Eastern Winds')
  const memberLink = (await link('Member link')).value
  const adminLink = (await link('Admin link')).value

  await user.click(screen.getByRole('button', { name: 'Copy the admin link' }))
  expect(await navigator.clipboard.readText()).toBe(adminLink)
  expect(await screen.findByText('Copied.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Copy the member link' }))
  expect(await navigator.clipboard.readText()).toBe(memberLink)

  expect(screen.queryByRole('button', { name: 'Share the admin link' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Share the member link' }))
  expect(share.mock.calls).toEqual([[{ title: 'Eastern Winds', url: memberLink }]])
})

test('without a share sheet there is no Share', async () => {
  const { user } = renderApp('/new')
  await start(user, 'Eastern Winds')

  expect(await screen.findByRole('button', { name: 'Copy the member link' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Share/ })).not.toBeInTheDocument()
})

test('closing the share sheet is no error, but a failure is told', async () => {
  const share = withShareSheet()
  const { user } = renderApp('/new')
  await start(user, 'Eastern Winds')
  const button = await screen.findByRole('button', { name: 'Share the member link' })

  share.mockRejectedValueOnce(new DOMException('closed', 'AbortError'))
  await user.click(button)
  expect(screen.queryByText(/could not be shared/)).not.toBeInTheDocument()

  share.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
  await user.click(button)
  expect(await screen.findByText('The link could not be shared. Copy it instead.')).toBeInTheDocument()
})

test('when the browser refuses to copy, the link can be copied by hand', async () => {
  const { user } = renderApp('/new')
  await start(user, 'Eastern Winds')
  const field = await link('Admin link')
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('no', 'NotAllowedError'))

  await user.click(screen.getByRole('button', { name: 'Copy the admin link' }))

  expect(await screen.findByText('The link could not be copied. It is selected, so you can copy it yourself.')).toBeInTheDocument()
  expect(field).toHaveFocus()
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length])
})

// ---- The alliance page ----

test('the alliance page shows the alliance, the cycle, its stats and the coverage', async () => {
  startAt('2026-12-01T12:30:00Z')
  const backend = createFakeBackend()
  setMarket(backend, { Lisbon: { Pearls: [750, 10], Tin: [350, 5] }, Calicut: { Pearls: [750, 10] } })
  backend.state.observations.push({ ...backend.state.observations[0]!, id: '01JF0BZZZZZZZZZZZZZZZZZZZZ', status: 'processing', readings: [] })
  backend.state.observations[0]!.uploaded_at = '2026-12-01T11:20:00Z'
  backend.state.observations[1]!.uploaded_at = '2026-12-01T12:10:00Z'
  openAsMember('/alliance', { backend })

  expect(await screen.findByRole('heading', { level: 1, name: 'Northern Traders' })).toBeInTheDocument()
  expect(await screen.findByText(/Started on 2 November 2026/)).toBeInTheDocument()

  const cycle = screen.getByRole('region', { name: 'Current price cycle' })
  expect(cycle).toHaveTextContent('next reset in 1 h 30 min')
  const stats = within(cycle)
    .getAllByRole('term')
    .map((term) => [term.textContent, term.nextElementSibling!.textContent])
  expect(stats).toEqual([
    ['Cities', '2'],
    ['Prices', '3'],
    ['Disputed', '0'],
    ['Reading now', '1'],
    ['Uploads this cycle', '2'],
    ['Last upload', '20 min ago'],
  ])

  expect(screen.getByText('2 of 40 cities have prices')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'See the map' })).toHaveAttribute('href', '/map')
})

test('an alliance without uploads says so', async () => {
  storeAlliances(SOUTHERN)
  renderApp('/alliance')

  expect(await screen.findByText('0 of 40 cities have prices')).toBeInTheDocument()
  expect(screen.getByText('Last upload').nextElementSibling).toHaveTextContent('None yet')
})

test('the member link is on the alliance page, to copy and share', async () => {
  const share = withShareSheet()
  const { user } = openAsMember('/alliance')

  const url = `${location.origin}/#${SEED.memberToken}`
  expect(await link('Member link')).toHaveValue(url)
  await user.click(screen.getByRole('button', { name: 'Copy the member link' }))
  expect(await navigator.clipboard.readText()).toBe(url)
  await user.click(screen.getByRole('button', { name: 'Share the member link' }))
  expect(share).toHaveBeenCalledWith({ title: 'Northern Traders', url })
})

test('when the alliance cannot be loaded, it can be tried again', async () => {
  const backend = createFakeBackend()
  backend.handlers.unshift(http.get('/api/v1/coverage', () => HttpResponse.error(), { once: true }))
  const { user } = openAsMember('/alliance', { backend })

  expect(await screen.findByText('The alliance could not be loaded.')).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'This device' })).toHaveTextContent('Northern Traders')
  await user.click(screen.getByRole('button', { name: 'Try again' }))

  expect(await link('Member link')).toBeInTheDocument()
})

test('a last upload of days ago is told in days', async () => {
  startAt('2026-12-06T12:30:00Z')
  const backend = createFakeBackend()
  for (const upload of backend.state.observations) upload.uploaded_at = '2026-12-01T12:10:00Z'
  openAsMember('/alliance', { backend })

  expect((await screen.findByText('Last upload')).nextElementSibling).toHaveTextContent('5 days ago')
})

// ---- The alliances on this device ----

const NORTHERN_ADMIN = { ...NORTHERN, role: 'admin', token: SEED.adminToken } as const
const device = () => screen.getByRole('region', { name: 'This device' })
/** The stored alliances as the list shows them. */
const rows = () => within(device()).getAllByRole('listitem')

const [first, second, third] = SEED_MEDIA.map((m) => m.id)

test('"This device" lists the stored alliances with their roles and the uploads that can be corrected here', async () => {
  storeAlliances(NORTHERN_ADMIN, SOUTHERN)
  storeUploads(
    { token: 'uwe_one', ids: [first!, second!] },
    // Files the alliance had already: they can't be corrected from here.
    { token: null, ids: [third!], editable: false },
    { token: 'uwe_two', ids: ['01JF0BZZZZZZZZZZZZZZZZZZZZ'], allianceId: SOUTHERN.allianceId },
  )
  renderApp('/alliance')

  await link('Member link')
  expect(rows()).toHaveLength(2)
  expect(rows()[0]).toHaveTextContent(/Northern Traders.*Admin.*In use.*2 of your own uploads can still be corrected from this device/)
  expect(rows()[1]).toHaveTextContent(/Southern Cross.*Member.*1 of your own uploads can still be corrected from this device/)
  expect(within(rows()[0]!).queryByRole('button', { name: /Switch/ })).not.toBeInTheDocument()
})

test('switching from the list opens the other alliance', async () => {
  storeAlliances(NORTHERN, SOUTHERN)
  const { user } = renderApp('/alliance')
  await link('Member link')

  await user.click(screen.getByRole('button', { name: 'Switch to Southern Cross' }))

  expect(await screen.findByRole('heading', { level: 1, name: 'Southern Cross' })).toBeInTheDocument()
  await waitFor(async () => expect(await link('Member link')).toHaveValue(`${location.origin}/#${SEED.secondMemberToken}`))
  expect(stored().active).toBe(SOUTHERN.allianceId)
  expect(location.pathname).toBe('/alliance')
})

test('an alliance whose link no longer works says so, and can only be forgotten', async () => {
  storeAlliances(NORTHERN, { ...SOUTHERN, invalid: true })
  storeUploads({ token: 'uwe_two', ids: ['01JF0BZZZZZZZZZZZZZZZZZZZZ'], allianceId: SOUTHERN.allianceId })
  renderApp('/alliance')

  await link('Member link')
  expect(rows()[1]).toHaveTextContent('The link no longer works. Ask your admin for the new one.')
  // Edit tokens outlive a link.
  expect(rows()[1]).toHaveTextContent('1 of your own uploads can still be corrected from this device')
  expect(within(rows()[1]!).getAllByRole('button')).toEqual([screen.getByRole('button', { name: 'Forget Southern Cross' })])
})

test('forgetting from the list warns about corrections, and removes the alliance with its edit tokens', async () => {
  storeAlliances(NORTHERN, SOUTHERN)
  storeUploads({ token: 'uwe_one', ids: [first!] }, { token: 'uwe_two', ids: ['01JF0BZZZZZZZZZZZZZZZZZZZZ'], allianceId: SOUTHERN.allianceId })
  const { user } = renderApp('/alliance')
  await link('Member link')

  await user.click(screen.getByRole('button', { name: 'Forget Southern Cross' }))
  const dialog = screen.getByRole('alertdialog', { name: 'Forget Southern Cross?' })
  expect(dialog).toHaveTextContent("won't be able to correct your uploads")
  expect(stored().alliances).toHaveLength(2)
  await user.click(within(dialog).getByRole('button', { name: 'Forget' }))

  expect(rows()).toHaveLength(1)
  expect(stored()).toEqual({ alliances: [NORTHERN], active: NORTHERN.allianceId })
  expect(JSON.parse(localStorage.getItem('uw.editTokens')!)).toEqual([expect.objectContaining({ allianceId: NORTHERN.allianceId, token: 'uwe_one' })])
})

test('forgetting the only alliance leads to the landing page', async () => {
  storeAlliances(NORTHERN_ADMIN)
  const { user } = renderApp('/alliance')
  await link('Member link')

  await user.click(screen.getByRole('button', { name: 'Forget Northern Traders' }))
  const dialog = screen.getByRole('alertdialog')
  expect(dialog).toHaveTextContent('You need its admin link to get back in as an admin')
  await user.click(within(dialog).getByRole('button', { name: 'Forget' }))

  expect(await screen.findByRole('heading', { level: 1, name: 'Shared market prices for your alliance' })).toBeInTheDocument()
  expect(location.pathname).toBe('/')
  expect(stored()).toEqual({ alliances: [], active: null })
})
