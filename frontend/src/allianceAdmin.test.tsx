// What only an admin can do on the alliance page: show the admin link, rotate the links, delete the alliance.
import { render, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, test, vi } from 'vitest'
import { App } from './App'
import { createFakeBackend, type FakeBackend } from './fake/backend'
import { deleteAlliance, rotateLinks } from './fake/alliances'
import { SEED } from './fake/seed'
import { NORTHERN, openAsMember, SOUTHERN } from './test/member'
import { renderApp } from './test/renderApp'
import { storeAlliances, stored } from './test/storedAlliances'
import { storeUploads } from './test/storedUploads'
import { asksBeforeClosing, inAnotherTab } from './test/tabs'

const NORTHERN_ADMIN = { ...NORTHERN, role: 'admin', token: SEED.adminToken } as const

/** Opens the alliance page as an admin who has been here before. */
function openAsAdmin(options?: Parameters<typeof renderApp>[1]) {
  storeAlliances(NORTHERN_ADMIN)
  return renderApp('/alliance', options)
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'share')
})

const link = (name: string) => screen.findByRole<HTMLInputElement>('textbox', { name })
const linkOf = (token: string) => `${location.origin}/#${token}`

// ---- The admin link ----

test('members see nothing of what only admins can do', async () => {
  openAsMember('/alliance')

  await link('Member link')
  for (const name of ['Your admin link', 'Manage the alliance']) expect(screen.queryByRole('region', { name })).not.toBeInTheDocument()
  for (const name of [/admin link/i, 'Rotate links', 'Delete alliance']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
})

test('the admin link is hidden until it is asked for, and can then be copied', async () => {
  const { user } = openAsAdmin()
  await link('Member link')
  expect(screen.queryByRole('textbox', { name: 'Admin link' })).not.toBeInTheDocument()
  expect(document.body.innerHTML).not.toContain(SEED.adminToken)

  await user.click(screen.getByRole('button', { name: 'Show the admin link' }))

  expect(await link('Admin link')).toHaveValue(linkOf(SEED.adminToken))
  await user.click(screen.getByRole('button', { name: 'Copy the admin link' }))
  expect(await navigator.clipboard.readText()).toBe(linkOf(SEED.adminToken))

  await user.click(screen.getByRole('button', { name: 'Hide the admin link' }))
  expect(document.body.innerHTML).not.toContain(SEED.adminToken)
})

// ---- Rotating the links ----

/** The path as a handler has to spell it: `:rotate` would be a parameter. */
const ROTATE = '/api/v1/alliances/links\\:rotate'
const rotations = (requests: Request[]) => requests.filter((r) => r.url.endsWith('/alliances/links:rotate'))
const bearers = (requests: Request[]) => [...new Set(requests.map((r) => r.headers.get('Authorization')))]
const newLinks = () => screen.findByRole('heading', { level: 1, name: 'New links for Northern Traders' })

async function rotate(user: ReturnType<typeof renderApp>['user']) {
  await user.click(await screen.findByRole('button', { name: 'Rotate links' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Rotate links' }))
}

/** Something that happens only when the test lets it. */
function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, opened }
}

/** The links are rotated on the server at once, but its answer comes only when `answer` is called. */
function withLateAnswer(backend: FakeBackend) {
  const { open, opened } = gate()
  backend.handlers.unshift(
    http.post(ROTATE, async () => {
      const links = rotateLinks(backend.state, SEED.alliance.id, location.origin)
      await opened
      return HttpResponse.json(links)
    }),
  )
  return open
}

/** The links on the page, once they are the new ones; `adminToken` is the new token. */
async function shownLinks() {
  await newLinks()
  const member = (await link('Member link')).value
  const admin = (await link('Admin link')).value
  expect(member).toMatch(/#uwm_/)
  expect(admin).toMatch(/#uwa_/)
  expect([member, admin]).not.toContain(linkOf(SEED.memberToken))
  expect([member, admin]).not.toContain(linkOf(SEED.adminToken))
  return { member, admin, adminToken: admin.split('#')[1]! }
}

test('rotating asks first, then replaces the stored token and shows both new links', async () => {
  const share = vi.fn(async () => {})
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
  const { user, requests } = openAsAdmin()

  await user.click(await screen.findByRole('button', { name: 'Rotate links' }))
  const dialog = screen.getByRole('alertdialog', { name: 'Rotate both links?' })
  expect(dialog).toHaveTextContent('The member link and the admin link both change')
  expect(dialog).toHaveTextContent('the old member link stops working for everyone')
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(rotations(requests)).toEqual([])

  await rotate(user)

  const { member, admin, adminToken } = await shownLinks()
  expect(rotations(requests).map((r) => r.headers.get('Authorization'))).toEqual([`Bearer ${SEED.adminToken}`])
  expect(screen.getByRole('alert')).toHaveTextContent('The admin link is shown only now. Save it in a safe place')
  expect(stored()).toEqual({ alliances: [{ ...NORTHERN_ADMIN, token: adminToken }], active: NORTHERN.allianceId })

  await user.click(screen.getByRole('button', { name: 'Copy the admin link' }))
  expect(await navigator.clipboard.readText()).toBe(admin)
  await user.click(screen.getByRole('button', { name: 'Copy the member link' }))
  expect(await navigator.clipboard.readText()).toBe(member)
  await user.click(screen.getByRole('button', { name: 'Share the member link' }))
  expect(share).toHaveBeenCalledWith({ title: 'Northern Traders', url: member })

  // From here on, the old token is not used any more.
  const before = requests.length
  await user.click(screen.getByRole('button', { name: 'Done' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Northern Traders' })).toBeInTheDocument()
  expect(await link('Member link')).toHaveValue(member)
  expect(requests.length).toBeGreaterThan(before)
  expect(bearers(requests.slice(before))).toEqual([`Bearer ${adminToken}`])
})

test('while the links are being rotated, the page says not to close it, and closing the tab asks', async () => {
  const backend = createFakeBackend()
  const { open, opened } = gate()
  // Answers nothing itself: the backend does, once it is let go.
  backend.handlers.unshift(http.post(ROTATE, () => opened))
  const { user } = openAsAdmin({ backend })
  await screen.findByRole('button', { name: 'Rotate links' })
  expect(asksBeforeClosing()).toBe(false)

  await rotate(user)

  expect(await screen.findByText(/Don't close this page/)).toBeInTheDocument()
  expect(asksBeforeClosing()).toBe(true)
  open()
  await newLinks()
  expect(screen.queryByText(/Don't close this page/)).not.toBeInTheDocument()
  expect(asksBeforeClosing()).toBe(false)
})

test('a second tab follows to the new token', async () => {
  const { user, requests, container } = openAsAdmin()
  await link('Member link')
  const second = render(<App />)
  await within(second.container).findByRole('textbox', { name: 'Member link' })

  await user.click(within(container).getByRole('button', { name: 'Rotate links' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Rotate links' }))
  const memberLink = (await within(container).findByRole<HTMLInputElement>('textbox', { name: 'Member link' })).value
  await waitFor(() => expect(stored().alliances[0]!.token).not.toBe(SEED.adminToken))
  const before = requests.length
  inAnotherTab()

  await waitFor(() => expect(within(second.container).getByRole('textbox', { name: 'Member link' })).toHaveValue(memberLink))
  expect(bearers(requests.slice(before))).toEqual([`Bearer ${stored().alliances[0]!.token}`])
  expect(stored().alliances[0]!.invalid).toBe(false)
})

test('a 401 to the old token before the answer is there loses neither the page nor the new links', async () => {
  const backend = createFakeBackend()
  const answer = withLateAnswer(backend)
  const { user } = openAsAdmin({ backend })
  await link('Member link')
  await rotate(user)
  await screen.findByText(/Don't close this page/)

  // What another tab stores after its own request with the old token.
  inAnotherTab(() => localStorage.setItem('uw.alliances', JSON.stringify([{ ...NORTHERN_ADMIN, invalid: true }])))
  expect(screen.getByText(/Don't close this page/)).toBeInTheDocument()
  answer()

  const { adminToken } = await shownLinks()
  expect(stored()).toEqual({ alliances: [{ ...NORTHERN_ADMIN, token: adminToken }], active: NORTHERN.allianceId })
  await user.click(screen.getByRole('button', { name: 'Done' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Northern Traders' })).toBeInTheDocument()
})

test('the new links are shown also when the user went on to another page or alliance meanwhile', async () => {
  const backend = createFakeBackend()
  const answer = withLateAnswer(backend)
  storeAlliances(NORTHERN_ADMIN, SOUTHERN)
  const { user } = renderApp('/alliance', { backend })
  await link('Member link')
  await rotate(user)
  await screen.findByText(/Don't close this page/)

  await user.click(screen.getByRole('link', { name: 'Prices' }))
  await user.click(screen.getByRole('combobox', { name: 'Alliance' }))
  await user.click(screen.getByRole('option', { name: 'Southern Cross' }))
  answer()

  const { adminToken } = await shownLinks()
  expect(stored()).toEqual({ alliances: [{ ...NORTHERN_ADMIN, token: adminToken }, SOUTHERN], active: SOUTHERN.allianceId })

  // Going to another page is a way to leave them, too.
  await user.click(screen.getByRole('link', { name: 'Map' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Map' })).toBeInTheDocument()
})

test('when the new admin link cannot be stored, both links stay until the user says that they are saved', async () => {
  const { user } = openAsAdmin()
  await screen.findByRole('button', { name: 'Rotate links' })
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  await rotate(user)
  const { admin } = await shownLinks()
  full.mockRestore()

  expect(screen.getByText(/could not be stored on this device/)).toBeInTheDocument()
  expect(asksBeforeClosing()).toBe(true)
  for (const page of screen.queryAllByRole('link', { name: 'Prices' })) await user.click(page)
  expect(await link('Admin link')).toHaveValue(admin)

  await user.click(screen.getByRole('button', { name: 'I saved both links' }))
  expect(screen.queryByRole('textbox', { name: 'Admin link' })).not.toBeInTheDocument()
  expect(asksBeforeClosing()).toBe(false)
})

test('a 403 is shown as missing rights, and nothing changes', async () => {
  // The token is a member's, whatever this device believes.
  storeAlliances({ ...NORTHERN_ADMIN, token: SEED.memberToken })
  const { user } = renderApp('/alliance')

  await rotate(user)

  expect(await screen.findByRole('alert')).toHaveTextContent('Only an admin can rotate the links. The link on this device has no admin rights.')
  expect(stored().alliances).toEqual([{ ...NORTHERN_ADMIN, token: SEED.memberToken }])
  await user.click(screen.getByRole('button', { name: 'Back' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Northern Traders' })).toBeInTheDocument()
})

test('without an answer, the page says that the links may have changed, and it can be tried again', async () => {
  const backend = createFakeBackend()
  backend.handlers.unshift(http.post(ROTATE, () => HttpResponse.error(), { once: true }))
  const { user } = openAsAdmin({ backend })

  await rotate(user)

  expect(await screen.findByRole('alert')).toHaveTextContent('No usable answer came from the server, so the links may have changed or not.')
  expect(stored().alliances).toEqual([NORTHERN_ADMIN])
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  await newLinks()
  expect(stored().alliances[0]!.token).not.toBe(SEED.adminToken)
})

test('when the links were rotated already, the page says that the admin link no longer works', async () => {
  const backend = createFakeBackend()
  const { user } = openAsAdmin({ backend })
  await link('Member link')
  backend.state.tokens.delete(SEED.adminToken)

  await rotate(user)

  expect(await screen.findByRole('alert')).toHaveTextContent('The admin link on this device no longer works.')
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Back' }))
  expect(await screen.findByRole('region', { name: 'Links that no longer work' })).toHaveTextContent('Northern Traders')
})

// ---- Deleting the alliance ----

const deletions = (requests: Request[]) => requests.filter((r) => r.method === 'DELETE')
const landingPage = () => screen.findByRole('heading', { level: 1, name: 'Shared market prices for your alliance' })

/** Opens the question, and types the name. */
async function askToDelete(user: ReturnType<typeof renderApp>['user'], name: string) {
  await user.click(await screen.findByRole('button', { name: 'Delete alliance' }))
  const dialog = screen.getByRole('alertdialog', { name: 'Delete Northern Traders?' })
  await user.type(within(dialog).getByRole('textbox', { name: 'Type the name of the alliance to confirm' }), name)
  return { dialog, confirm: within(dialog).getByRole('button', { name: 'Delete alliance' }) }
}

test('deleting needs the typed name, then forgets the alliance with its edit tokens and leads to the landing page', async () => {
  storeUploads({ token: 'uwe_one', ids: ['01JF0BZZZZZZZZZZZZZZZZZZZZ'] })
  const { user, requests } = openAsAdmin()
  await link('Member link')

  const { dialog, confirm } = await askToDelete(user, 'Northern')
  expect(dialog).toHaveTextContent("can't be undone")
  expect(confirm).toBeDisabled()
  await user.click(confirm)
  expect(deletions(requests)).toEqual([])

  await user.type(within(dialog).getByRole('textbox'), ' Traders')
  await user.click(confirm)

  expect(await landingPage()).toBeInTheDocument()
  expect(location.pathname).toBe('/')
  expect(deletions(requests).map((r) => [new URL(r.url).pathname, r.headers.get('Authorization')])).toEqual([
    ['/api/v1/alliances', `Bearer ${SEED.adminToken}`],
  ])
  expect(stored()).toEqual({ alliances: [], active: null })
  expect(JSON.parse(localStorage.getItem('uw.editTokens')!)).toEqual([])
})

test('after deleting, the app goes on with another stored alliance', async () => {
  storeAlliances(NORTHERN_ADMIN, SOUTHERN)
  const { user } = renderApp('/alliance')

  const { confirm } = await askToDelete(user, 'Northern Traders')
  await user.click(confirm)

  expect(await screen.findByRole('heading', { level: 1, name: 'Southern Cross' })).toBeInTheDocument()
  expect(stored()).toEqual({ alliances: [SOUTHERN], active: SOUTHERN.allianceId })
})

test('cancelling deletes nothing, and the name has to be typed again', async () => {
  const { user, requests } = openAsAdmin()

  const { dialog } = await askToDelete(user, 'Northern Traders')
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

  expect(deletions(requests)).toEqual([])
  expect(stored().alliances).toEqual([NORTHERN_ADMIN])
  expect((await askToDelete(user, ' ')).confirm).toBeDisabled()
})

test('a 403 to a deletion is shown as missing rights, and the alliance stays', async () => {
  storeAlliances({ ...NORTHERN_ADMIN, token: SEED.memberToken })
  const { user } = renderApp('/alliance')

  const { confirm } = await askToDelete(user, 'Northern Traders')
  await user.click(confirm)

  expect(await screen.findByRole('alert')).toHaveTextContent('Only an admin can delete the alliance. The link on this device has no admin rights.')
  expect(stored().alliances).toHaveLength(1)
})

test('a deletion that got no answer can be tried again', async () => {
  const backend = createFakeBackend()
  backend.handlers.unshift(http.delete('/api/v1/alliances', () => HttpResponse.error(), { once: true }))
  const { user } = openAsAdmin({ backend })

  await user.click((await askToDelete(user, 'Northern Traders')).confirm)
  expect(await screen.findByRole('alert')).toHaveTextContent('No usable answer came from the server')
  expect(stored().alliances).toEqual([NORTHERN_ADMIN])

  await user.click((await askToDelete(user, 'Northern Traders')).confirm)
  expect(await landingPage()).toBeInTheDocument()
})

test('trying again after a deletion whose answer got lost forgets the alliance', async () => {
  storeAlliances(NORTHERN_ADMIN, SOUTHERN)
  const backend = createFakeBackend()
  backend.handlers.unshift(
    http.delete(
      '/api/v1/alliances',
      () => {
        deleteAlliance(backend.state, SEED.alliance.id)
        return HttpResponse.error()
      },
      { once: true },
    ),
  )
  const { user } = renderApp('/alliance', { backend })
  await link('Member link')
  await user.click((await askToDelete(user, 'Northern Traders')).confirm)
  await screen.findByText(/No usable answer came from the server/)

  await user.click((await askToDelete(user, 'Northern Traders')).confirm)

  // The other alliance, by way of the landing page.
  expect(await screen.findByText('0 of 0 prices')).toBeInTheDocument()
  expect(location.pathname).toBe('/prices')
  expect(stored()).toEqual({ alliances: [SOUTHERN], active: SOUTHERN.allianceId })
})

test('a 401 to another request before the deletion is answered still forgets the alliance', async () => {
  const backend = createFakeBackend()
  const { open, opened } = gate()
  backend.handlers.unshift(
    http.delete('/api/v1/alliances', async () => {
      await opened
      return new HttpResponse(null, { status: 204 })
    }),
  )
  const { user } = openAsAdmin({ backend })
  await user.click((await askToDelete(user, 'Northern Traders')).confirm)

  inAnotherTab(() => localStorage.setItem('uw.alliances', JSON.stringify([{ ...NORTHERN_ADMIN, invalid: true }])))
  await landingPage()
  open()

  await waitFor(() => expect(stored()).toEqual({ alliances: [], active: null }))
  expect(screen.queryByRole('region', { name: 'Links that no longer work' })).not.toBeInTheDocument()
})
