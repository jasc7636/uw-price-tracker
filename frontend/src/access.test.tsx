// Access: alliance links, the stored alliances, and who sees which page.
import { act, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { expect, test } from 'vitest'
import type { StoredAlliance } from './access/tokenStore'
import { createFakeBackend, type FakeBackend } from './fake/backend'
import { SEED } from './fake/seed'
import { loadImages } from './test/images'
import { renderApp } from './test/renderApp'
import { server } from './test/server'

// The page titles are in a <header> too, which Testing Library counts as a banner. The app's comes first.
const appBar = () => screen.getAllByRole('banner')[0]!

const pricesPage = () => screen.findByRole('heading', { level: 1, name: 'Market prices' })
const landingPage = () => screen.findByRole('heading', { level: 1, name: 'Shared market prices for your alliance' })

test("opening a member link stores the alliance, cleans the address bar and shows the alliance's prices", async () => {
  const { requests } = renderApp(`/#${SEED.memberToken}`)

  expect(location.hash).toBe('')
  expect(await pricesPage()).toBeInTheDocument()
  expect(location.pathname).toBe('/prices')
  expect(await screen.findAllByText('Pearls')).not.toHaveLength(0)
  expect(appBar()).toHaveTextContent('Northern Traders')

  expect(requests.length).toBeGreaterThan(0)
  for (const request of requests) {
    expect(request.headers.get('Authorization')).toBe(`Bearer ${SEED.memberToken}`)
    expect(request.url).not.toContain('token=')
  }
})

test('the alliance is still there after a restart', async () => {
  const { unmount } = renderApp(`/#${SEED.memberToken}`)
  await pricesPage()
  unmount()

  renderApp('/')

  expect(await pricesPage()).toBeInTheDocument()
  expect(await screen.findAllByText('Pearls')).not.toHaveLength(0)
})

test.each(['/prices', '/uploads', '/uploads/01JF0B8R4QK7N2V9W3X5Y6Z7A1', '/routes', '/map', '/alliance', '/nothing-here'])(
  'without an alliance, %s leads to the landing page',
  async (url) => {
    const { requests } = renderApp(url)

    expect(await landingPage()).toBeInTheDocument()
    expect(location.pathname).toBe('/')
    expect(requests).toEqual([])
  },
)

test('without an alliance, /new can be opened', async () => {
  renderApp('/new')

  expect(await screen.findByRole('heading', { level: 1, name: 'Start a new alliance' })).toBeInTheDocument()
  expect(location.pathname).toBe('/new')
})

test('the landing page explains the site and leads to a new alliance', async () => {
  const { user } = renderApp('/')

  await landingPage()
  expect(screen.getAllByRole('listitem').map((step) => step.textContent)).toEqual([
    expect.stringContaining('Screenshot a market'),
    expect.stringContaining('Upload it here'),
    expect.stringContaining('Prices appear for everyone'),
  ])
  expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()

  await user.click(screen.getByRole('link', { name: 'Start a new alliance' }))
  expect(location.pathname).toBe('/new')
})

test.each([
  ['a link', `https://uw.example/#${SEED.memberToken}`],
  ['a link inside a message', `Join us: https://uw.example/#${SEED.memberToken} see you there`],
  ['a bare token', ` ${SEED.memberToken}\n`],
])('%s can be pasted on the landing page', async (_, text) => {
  const { user } = renderApp('/')

  await user.click(await screen.findByRole('textbox', { name: 'Alliance link' }))
  await user.paste(text)
  await user.click(screen.getByRole('button', { name: 'Open' }))

  expect(await pricesPage()).toBeInTheDocument()
  expect(appBar()).toHaveTextContent('Northern Traders')
})

test('text without a link in it is refused on the landing page, without asking the server', async () => {
  const { user, requests } = renderApp('/')

  await user.type(await screen.findByRole('textbox', { name: 'Alliance link' }), 'https://uw.example/{Enter}')

  expect(screen.getByRole('textbox', { name: 'Alliance link' })).toBeInvalid()
  expect(screen.getByText(/There is no alliance link in this text/)).toBeInTheDocument()
  expect(requests).toEqual([])
})

// ---- Merging a link into the stored alliances ----

/** What local storage holds about access. */
const stored = () => ({
  alliances: JSON.parse(localStorage.getItem('uw.alliances') ?? '[]') as unknown[],
  active: localStorage.getItem('uw.activeAlliance'),
})

const northern: StoredAlliance = { allianceId: SEED.alliance.id, name: 'Northern Traders', role: 'member', token: SEED.memberToken, invalid: false }
const northernAdmin: StoredAlliance = { ...northern, role: 'admin', token: SEED.adminToken }
const southern: StoredAlliance = {
  allianceId: SEED.secondAlliance.id,
  name: 'Southern Cross',
  role: 'member',
  token: SEED.secondMemberToken,
  invalid: false,
}

/** Puts alliances into local storage, as an earlier visit left them. The first one is active. */
function store(...alliances: StoredAlliance[]) {
  localStorage.setItem('uw.alliances', JSON.stringify(alliances))
  localStorage.setItem('uw.activeAlliance', alliances[0]!.allianceId)
}

test('a link of a second alliance is added and made active', async () => {
  store(northern)
  renderApp(`/#${SEED.secondMemberToken}`)

  await pricesPage()
  expect(stored()).toEqual({ alliances: [northern, southern], active: southern.allianceId })
})

test('an admin link replaces the stored member link of its alliance', async () => {
  store(northern)
  renderApp(`/#${SEED.adminToken}`)

  await pricesPage()
  expect(stored()).toEqual({ alliances: [northernAdmin], active: northern.allianceId })
})

test('a member link replaces a stored admin link only after a confirm', async () => {
  store(northernAdmin)
  const { user } = renderApp(`/#${SEED.memberToken}`)

  const dialog = await screen.findByRole('alertdialog', { name: 'Give up admin rights on this device?' })
  expect(dialog).toHaveTextContent('Northern Traders')
  expect(stored().alliances).toEqual([northernAdmin])

  await user.click(within(dialog).getByRole('button', { name: 'Use the member link' }))

  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(stored().alliances).toEqual([northern])
})

test('declining keeps the admin link, and opens its alliance', async () => {
  store(southern, northernAdmin)
  const { user } = renderApp(`/#${SEED.memberToken}`)

  await user.click(await screen.findByRole('button', { name: 'Stay admin' }))

  await pricesPage()
  expect(stored()).toEqual({ alliances: [southern, northernAdmin], active: northern.allianceId })
})

test('a link opened in a tab that already shows the app is read too', async () => {
  store(northern)
  renderApp('/uploads')

  act(() => {
    location.hash = SEED.secondMemberToken
  })

  await waitFor(() => expect(stored().active).toBe(southern.allianceId))
  expect(location.hash).toBe('')
  expect(location.pathname).toBe('/uploads')
})

test("a link that doesn't work says so, and leaves the stored alliances alone", async () => {
  store(northern)
  const { user } = renderApp('/#uwm_replacedLongAgo')

  expect(await screen.findByRole('alert')).toHaveTextContent("This link doesn't work. Ask your admin for the new link.")
  expect(await pricesPage()).toBeInTheDocument()
  expect(stored()).toEqual({ alliances: [northern], active: northern.allianceId })

  await user.click(screen.getByRole('button', { name: 'Dismiss this message' }))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('a link that could not be checked can be tried again', async () => {
  const backend = createFakeBackend()
  backend.handlers.unshift(http.get('/api/v1/alliances', () => HttpResponse.error(), { once: true }))
  const { user } = renderApp(`/#${SEED.memberToken}`, { backend })

  expect(await screen.findByRole('alert')).toHaveTextContent('The link could not be checked')
  await user.click(screen.getByRole('button', { name: 'Try again' }))

  expect(await pricesPage()).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

/** Resolves once the app got an answer with `status` from /api/v1/`path`. */
const answered = (path: string, status: number) =>
  new Promise<void>((resolve) => {
    server.events.on('response:mocked', ({ request, response }) => {
      // The app's own handlers of the response run before the next task.
      if (request.url.endsWith(`/api/v1/${path}`) && response.status === status) setTimeout(resolve)
    })
  })

// ---- Links that stop working, forgetting and switching ----

/** The link of the token is replaced by its admin, or its alliance deleted. */
const rotate = (backend: FakeBackend, token: string) => backend.state.tokens.delete(token)

test('a 401 marks the active alliance invalid, and the landing page says what to do', async () => {
  store(northern)
  const backend = createFakeBackend()
  rotate(backend, SEED.memberToken)
  renderApp('/prices', { backend })

  await landingPage()
  expect(location.pathname).toBe('/')
  const list = screen.getByRole('region', { name: 'Links that no longer work' })
  expect(list).toHaveTextContent('Northern Traders')
  expect(list).toHaveTextContent('Ask your admin for the new link')
  expect(stored()).toEqual({ alliances: [{ ...northern, invalid: true }], active: northern.allianceId })
})

test('the new link makes an invalid alliance work again', async () => {
  store({ ...northern, token: 'uwm_replaced', invalid: true })
  renderApp(`/#${SEED.memberToken}`)

  await pricesPage()
  expect(stored().alliances).toEqual([northern])
})

test('opening a stored link that no longer works marks its alliance invalid', async () => {
  store(southern, northern)
  const backend = createFakeBackend()
  rotate(backend, SEED.memberToken)
  renderApp(`/#${SEED.memberToken}`, { backend })

  await screen.findByRole('alert')
  expect(stored().alliances).toEqual([southern, { ...northern, invalid: true }])
})

test('a 401 for a token that another tab has replaced since leaves the new one alone', async () => {
  store(northern)
  const late: Promise<unknown>[] = []
  let answer = () => {}
  const replaced = new Promise<void>((resolve) => {
    answer = resolve
  })
  const backend = createFakeBackend()
  rotate(backend, SEED.memberToken)
  backend.handlers.unshift(
    http.get('/api/v1/*', async ({ request }) => {
      if (request.headers.get('Authorization') === `Bearer ${SEED.memberToken}`) await replaced
    }),
  )
  renderApp('/prices', { backend })
  for (const path of ['alliances', 'prices']) late.push(answered(path, 401))
  await screen.findByText('Loading prices…')

  inAnotherTab(() => localStorage.setItem('uw.alliances', JSON.stringify([northernAdmin])))
  expect(await screen.findAllByText('Pearls')).not.toHaveLength(0)
  await act(async () => {
    answer()
    await Promise.all(late)
  })

  expect(stored().alliances).toEqual([northernAdmin])
})

test('an alliance is forgotten after a confirm', async () => {
  store({ ...northern, invalid: true })
  const { user } = renderApp('/')

  await user.click(await screen.findByRole('button', { name: 'Forget Northern Traders' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
  expect(stored().alliances).toHaveLength(1)

  await user.click(screen.getByRole('button', { name: 'Forget Northern Traders' }))
  const dialog = screen.getByRole('alertdialog', { name: 'Forget Northern Traders?' })
  expect(dialog).toHaveTextContent("won't be able to correct your uploads")
  await user.click(within(dialog).getByRole('button', { name: 'Forget' }))

  expect(stored()).toEqual({ alliances: [], active: null })
  expect(screen.queryByText('Northern Traders')).not.toBeInTheDocument()
})

test('forgetting the active alliance moves on to one whose link works', async () => {
  store({ ...northern, invalid: true }, southern)
  const { user } = renderApp('/')

  await user.click(await screen.findByRole('button', { name: 'Forget Northern Traders' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Forget' }))

  await pricesPage()
  expect(appBar()).toHaveTextContent('Southern Cross')
  expect(stored()).toEqual({ alliances: [southern], active: southern.allianceId })
})

test('after forgetting, a link that stops working is reported instead of switching to yet another alliance', async () => {
  const eastern: StoredAlliance = { ...southern, allianceId: '01JEZZ0000EASTERN0000000000', name: 'Eastern', token: 'uwm_eastern' }
  store({ ...eastern, invalid: true }, northern, southern)
  const { user, backend, unmount } = renderApp('/')
  await user.click(await screen.findByRole('button', { name: 'Forget Eastern' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Forget' }))
  expect(await screen.findAllByText('Pearls')).not.toHaveLength(0)
  unmount()

  rotate(backend, SEED.memberToken)
  renderApp('/', { backend })

  expect(await screen.findByRole('region', { name: 'Links that no longer work' })).toHaveTextContent('Northern Traders')
})

test('with two alliances stored, the header switches between them', async () => {
  store(northern, southern)
  const { user, requests } = renderApp('/prices')
  expect(await screen.findAllByText('Pearls')).not.toHaveLength(0)

  await user.click(screen.getByRole('combobox', { name: 'Alliance' }))
  await user.click(screen.getByRole('option', { name: 'Southern Cross' }))

  expect(await screen.findByText('0 of 0 prices')).toBeInTheDocument()
  expect(screen.queryByText('Pearls')).not.toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Alliance' })).toHaveTextContent('Southern Cross')
  expect(stored().active).toBe(southern.allianceId)
  expect(requests.at(-1)!.headers.get('Authorization')).toBe(`Bearer ${SEED.secondMemberToken}`)
})

test('with one alliance stored, there is no switcher', async () => {
  store(northern)
  renderApp('/uploads')

  expect(appBar()).toHaveTextContent('Northern Traders')
  expect(screen.queryByRole('combobox', { name: 'Alliance' })).not.toBeInTheDocument()
})

// ---- Other tabs ----

/** Changes local storage the way another tab does: this one only gets the events. */
function inAnotherTab(change: () => void) {
  change()
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'uw.alliances', storageArea: localStorage }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'uw.activeAlliance', storageArea: localStorage }))
  })
}

test('a switch in another tab is followed', async () => {
  store(northern, southern)
  renderApp('/prices')
  expect(await screen.findAllByText('Pearls')).not.toHaveLength(0)

  inAnotherTab(() => localStorage.setItem('uw.activeAlliance', southern.allianceId))

  expect(await screen.findByText('0 of 0 prices')).toBeInTheDocument()
  expect(appBar()).toHaveTextContent('Southern Cross')
})

test('a token replaced in another tab is used from then on', async () => {
  store(northern)
  const { requests } = renderApp('/prices')
  await screen.findAllByText('Pearls')
  const before = requests.length

  inAnotherTab(() => localStorage.setItem('uw.alliances', JSON.stringify([northernAdmin])))

  await waitFor(() => expect(requests.length).toBeGreaterThan(before))
  for (const request of requests.slice(before)) expect(request.headers.get('Authorization')).toBe(`Bearer ${SEED.adminToken}`)
})

test('an alliance forgotten in another tab is gone here too', async () => {
  store(northern)
  renderApp('/uploads')

  inAnotherTab(() => localStorage.clear())

  expect(await landingPage()).toBeInTheDocument()
  expect(location.pathname).toBe('/')
})

// ---- Media ----

test('a source loads its screenshot with ?token=, and everything else with a bearer header', async () => {
  loadImages()
  store(northern)
  const { user, requests } = renderApp('/prices')

  await user.click((await screen.findAllByRole('button', { name: /reading/ }))[0]!)
  const source = await screen.findByRole('img', { name: 'Source with the reading marked' })

  const media = requests.filter((r) => new URL(r.url).pathname.endsWith('/media'))
  expect(media).toHaveLength(1)
  expect(new URL(media[0]!.url).searchParams.get('token')).toBe(SEED.memberToken)
  expect(source.querySelector('image')).toHaveAttribute('href', media[0]!.url)

  const calls = requests.filter((r) => !media.includes(r))
  expect(calls.some((r) => r.url.includes('/observations/'))).toBe(true)
  for (const call of calls) {
    expect(call.headers.get('Authorization')).toBe(`Bearer ${SEED.memberToken}`)
    expect(new URL(call.url).search).toBe('')
  }
})
