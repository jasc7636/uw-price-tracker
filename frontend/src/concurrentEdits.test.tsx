// Two people change the same upload at the same time: who saves or deletes later learns what the other one did first.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { getResponse, http, HttpResponse } from 'msw'
import { beforeEach, expect, test } from 'vitest'
import type { Observation } from './api/types'
import { createFakeBackend, type FakeBackend } from './fake/backend'
import { SEED, SEED_MEDIA } from './fake/seed'
import { formatDateTime, toLocalInput } from './lib/format'
import { NORTHERN } from './test/member'
import { renderApp } from './test/renderApp'
import { recordScrolling } from './test/scrolling'
import { storeAlliances } from './test/storedAlliances'
import { storeUploads } from './test/storedUploads'
import { appUrl } from './test/url'
import { server } from './test/server'

/** Boston's Purchase tab. It misreads Pearls: 795 at 106 %. */
const UPLOAD = SEED_MEDIA[1]
const EDIT_TOKEN = 'uwe_mine'

beforeEach(() => {
  recordScrolling()
})

/** Opens the page of the upload as its uploader. */
function openPage(backend: FakeBackend) {
  storeAlliances(NORTHERN)
  storeUploads({ token: EDIT_TOKEN, ids: [UPLOAD.id] })
  backend.state.tokens.set(EDIT_TOKEN, { allianceId: SEED.alliance.id, role: 'edit', covers: [UPLOAD.id] })
  return renderApp(`/uploads/${UPLOAD.id}`, { backend })
}
async function openMine() {
  const app = openPage(createFakeBackend())
  await screen.findByRole('listitem', { name: PEARLS })
  return app
}
type User = Awaited<ReturnType<typeof openMine>>['user']

const PEARLS = 'Pearls in Boston'
const LEATHER = 'Leather in Boston'
const AGATE = 'Agate in Boston'

const card = (name: string) => within(screen.getByRole('listitem', { name }))
const button = (name: string) => screen.getByRole('button', { name })
const toast = () => screen.findByRole('region', { name: 'Changed meanwhile' })
const noToast = () => expect(screen.queryByRole('region', { name: 'Changed meanwhile' })).not.toBeInTheDocument()
const bar = () => within(screen.getByRole('region', { name: 'Changes' }))
const marked = () =>
  screen
    .getAllByRole('listitem')
    .filter((item) => within(item).queryByText('Changed meanwhile'))
    .map((item) => within(item).getByRole('button', { name: / in / }).textContent)
const patches = (requests: Request[]) => requests.filter((r) => r.method === 'PATCH')
const bodyOf = (request: Request | undefined) => request!.json()

/** Types a value into a field of a reading. */
async function fill(user: User, reading: string, field: string, value: string) {
  if (!card(reading).queryByLabelText(field)) await user.click(card(reading).getByRole('button', { name: 'Edit reading' }))
  await user.clear(card(reading).getByLabelText(field))
  await user.type(card(reading).getByLabelText(field), value)
}

/** Holds back the answers to one kind of request, from now until the returned function is called. */
function hold(backend: FakeBackend, method: 'get' | 'delete') {
  const others = [...backend.handlers]
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  const held = http[method]('/api/v1/observations/:oid', async ({ request }) => {
    const answer = await getResponse(others, request)
    await released
    return answer
  })
  server.use(held)
  return release
}
/** The next changes arrive, but their answer gets lost. */
function loseNextAnswer(backend: FakeBackend) {
  const others = [...backend.handlers]
  const lost = async ({ request }: { request: Request }) => {
    await getResponse(others, request)
    return HttpResponse.error()
  }
  server.use(http.patch('/api/v1/observations/:oid', lost, { once: true }))
}

/** An admin changes the upload on another device. */
async function adminSaves(backend: FakeBackend, patch: object) {
  const at = appUrl(`/api/v1/observations/${UPLOAD.id}`)
  const headers = { Authorization: `Bearer ${SEED.adminToken}` }
  const { version } = (await (await getResponse(backend.handlers, new Request(at, { headers })))!.json()) as Observation
  const saved = await getResponse(backend.handlers, new Request(`${at}?version=${version}`, { method: 'PATCH', headers, body: JSON.stringify(patch) }))
  expect(saved!.status).toBe(200)
}
const idOf = (backend: FakeBackend, item: string) => backend.state.observations[1]!.readings.find((r) => r.item?.value === item)!.id
/** Waits until the card of a reading shows a saved value: `row` is how its row begins. */
const saved = (reading: string, row: RegExp) => waitFor(() => expect(card(reading).getByRole('row', { name: row })).toBeInTheDocument())

// ---- Saving ----

test('when someone else changed another reading, both changes are shown, and one click saves again', async () => {
  const { user, backend, requests } = await openMine()
  await fill(user, LEATHER, 'Stock', '600')
  await adminSaves(backend, {
    readings: [
      { id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 },
      { id: idOf(backend, 'Agate'), delete: true },
    ],
  })

  await user.click(button('Save'))

  expect(within(await toast()).getByRole('alert')).toHaveTextContent(
    'This upload was changed meanwhile: 1 reading changed, 1 deleted. Your changes are not saved yet.',
  )
  expect(card(PEARLS).getByRole('row', { name: /^Price 780/ })).toBeInTheDocument()
  expect(marked()).toEqual([PEARLS])
  expect(screen.queryByRole('listitem', { name: AGATE })).not.toBeInTheDocument()
  expect(card(LEATHER).getByLabelText('Stock')).toHaveValue('600')
  expect(bar().getByText('1 change')).toBeInTheDocument()
  expect(patches(requests)).toHaveLength(1)

  await user.click(within(await toast()).getByRole('button', { name: 'Save again' }))

  await waitFor(noToast)
  expect(card(LEATHER).getByRole('row', { name: /^Stock 600/ })).toBeInTheDocument()
  expect(await bodyOf(patches(requests)[1])).toEqual({ readings: [{ id: idOf(backend, 'Leather'), stock: 600 }] })
  // One still sees what the other one did.
  expect(marked()).toEqual([PEARLS])
})

test('with the toast dismissed, one goes on editing and saves as usual', async () => {
  const { user, backend } = await openMine()
  await fill(user, LEATHER, 'Stock', '600')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), stock: 5 }] })
  await user.click(button('Save'))

  await user.click(within(await toast()).getByRole('button', { name: 'Dismiss' }))

  noToast()
  expect(marked()).toEqual([PEARLS])
  await fill(user, LEATHER, 'Stock', '700')
  await user.click(button('Save'))
  await saved(LEATHER, /^Stock 700/)
  await saved(PEARLS, /^Stock 5 /)
})

test('someone may change the upload again before it is saved again', async () => {
  const { user, backend } = await openMine()
  await fill(user, LEATHER, 'Stock', '600')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), stock: 5 }] })
  await user.click(button('Save'))
  await toast()
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Agate'), stock: 6 }] })

  await user.click(within(await toast()).getByRole('button', { name: 'Save again' }))

  await waitFor(() => expect(marked().sort()).toEqual([AGATE, PEARLS]))
  expect(bar().getByText('1 change')).toBeInTheDocument()
  await user.click(within(await toast()).getByRole('button', { name: 'Save again' }))
  await saved(LEATHER, /^Stock 600/)
})

// ---- Both changed the same ----

test('of a reading that both corrected, the saved values win until one chooses one\'s own', async () => {
  const { user, backend, requests } = await openMine()
  await fill(user, PEARLS, 'Price', '813')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 }] })

  await user.click(button('Save'))

  expect(within(await toast()).getByRole('alert')).toHaveTextContent('1 reading changed.')
  // Nothing is left to save, as long as one doesn't choose one's own.
  expect(within(await toast()).queryByRole('button', { name: 'Save again' })).not.toBeInTheDocument()
  expect(card(PEARLS).getByRole('row', { name: /^Price 780/ })).toBeInTheDocument()
  expect(card(PEARLS).getByText('You had entered price 813, percent 108.')).toBeInTheDocument()

  await user.click(card(PEARLS).getByRole('button', { name: 'Use mine' }))

  expect(card(PEARLS).getByLabelText('Price')).toHaveValue('813')
  expect(card(PEARLS).queryByText(/You had entered/)).not.toBeInTheDocument()
  expect(patches(requests)).toHaveLength(1)
  await user.click(button('Save'))
  await saved(PEARLS, /^Price 813/)
})

test('different fields of the same reading are not mixed', async () => {
  const { user, backend } = await openMine()
  await fill(user, PEARLS, 'Stock', '600')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 }] })

  await user.click(button('Save'))

  expect(await card(PEARLS).findByText('You had entered stock 600.')).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Changes' })).not.toBeInTheDocument()
})

test('a confirmation of a reading that was corrected meanwhile can become a correction', async () => {
  const { user, backend } = await openMine()
  await user.click(card(LEATHER).getByRole('button', { name: 'Edit reading' }))
  await user.click(card(PEARLS).getByRole('button', { name: 'Confirm values' }))
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 }] })

  await user.click(button('Save'))

  expect(await card(PEARLS).findByText('You wanted to confirm price 795, percent 106.')).toBeInTheDocument()
  await saved(PEARLS, /^Price 780/)
  await user.click(card(PEARLS).getByRole('button', { name: 'Use mine' }))
  expect(card(PEARLS).getByLabelText('Price')).toHaveValue('795')
  expect(bar().getByText('1 change')).toBeInTheDocument()
})

test('a reading that was corrected meanwhile is not deleted, unless one wants it again', async () => {
  const { user, backend } = await openMine()
  await user.click(card(PEARLS).getByRole('button', { name: 'Delete reading' }))
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 }] })

  await user.click(button('Save'))

  expect(await card(PEARLS).findByText('You wanted to delete it.')).toBeInTheDocument()
  await user.click(card(PEARLS).getByRole('button', { name: 'Use mine' }))
  expect(card(PEARLS).getByText(/Deleted when you save/)).toBeInTheDocument()
  await user.click(button('Save'))
  await waitFor(() => expect(screen.queryByRole('listitem', { name: PEARLS })).not.toBeInTheDocument())
})

test('the toast names a reading that one changed and someone else deleted', async () => {
  const { user, backend } = await openMine()
  await fill(user, PEARLS, 'Stock', '600')
  await fill(user, LEATHER, 'Stock', '700')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), delete: true }] })

  await user.click(button('Save'))

  expect(within(await toast()).getByRole('alert')).toHaveTextContent(
    '1 reading deleted. You had changed Pearls in Boston, which is gone. Your other changes are not saved yet.',
  )
  expect(bar().getByText('1 change')).toBeInTheDocument()
})

test('a missing reading that both added is not added twice', async () => {
  const { user, backend } = await openMine()
  await user.click(button('Add a missing reading'))
  await user.selectOptions(card('New reading 1').getByLabelText('Good'), 'Cloth')
  await user.type(card('New reading 1').getByLabelText('Price'), '250')
  await adminSaves(backend, { readings: [{ city: 'Boston', item: 'Cloth', price: 245, price_pct: 98 }] })

  await user.click(button('Save'))

  expect(await screen.findAllByRole('listitem', { name: 'Cloth in Boston' })).toHaveLength(1)
  expect(screen.queryByRole('listitem', { name: 'New reading 1' })).not.toBeInTheDocument()
  expect(marked()).toEqual(['Cloth in Boston'])
  expect(card('Cloth in Boston').getByText('You had entered price 250, percent 100.')).toBeInTheDocument()
  await user.click(card('Cloth in Boston').getByRole('button', { name: 'Use mine' }))
  await user.click(button('Save'))
  await saved('Cloth in Boston', /^Price 250/)
})

test('of two new capture times, the saved one wins until one chooses one\'s own', async () => {
  const { user, backend } = await openMine()
  const at = (minutes: number) => new Date(Date.parse(backend.state.observations[1]!.uploaded_at) - minutes * 60_000).toISOString()
  const [mine, theirs] = [toLocalInput(at(20)), at(10)]
  await user.click(button('Change the capture time'))
  await user.clear(screen.getByLabelText('Captured'))
  await user.type(screen.getByLabelText('Captured'), mine)
  await adminSaves(backend, { captured_at: theirs })

  await user.click(button('Save'))

  expect(within(await toast()).getByRole('alert')).toHaveTextContent('This upload was changed meanwhile: the capture time changed.')
  const time = within(screen.getByRole('region', { name: 'Changed capture time' }))
  expect(time.getByText('Changed meanwhile')).toBeInTheDocument()
  expect(time.getByText(/^You had entered /)).toBeInTheDocument()
  await user.click(time.getByRole('button', { name: 'Use mine' }))
  expect(screen.getByLabelText('Captured')).toHaveValue(mine)
  await user.click(button('Save'))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Changes' })).not.toBeInTheDocument())
  expect(time.getByText(`Captured ${formatDateTime(mine)}`)).toBeInTheDocument()
})

test('when both did the same, it is saved', async () => {
  const { user, backend } = await openMine()
  await fill(user, PEARLS, 'Price', '813')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 813, price_pct: 108 }] })

  await user.click(button('Save'))

  await waitFor(() => expect(screen.queryByRole('region', { name: 'Changes' })).not.toBeInTheDocument())
  noToast()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(marked()).toEqual([])
  expect(card(PEARLS).getByRole('row', { name: /^Price 813/ })).toBeInTheDocument()
})

test('what was saved without an answer is told from what someone else changed', async () => {
  const { user, backend } = await openMine()
  await fill(user, PEARLS, 'Price', '813')
  loseNextAnswer(backend)
  await user.click(button('Save'))
  await bar().findByRole('alert')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Leather'), stock: 5 }] })

  await user.click(button('Save'))

  expect(within(await toast()).getByRole('alert')).toHaveTextContent('1 reading changed. Your changes are saved.')
  expect(marked()).toEqual([LEATHER])
  expect(screen.queryByRole('region', { name: 'Changes' })).not.toBeInTheDocument()
})

test('when the newest state can not be loaded, the changes are kept to try again', async () => {
  const { user, backend } = await openMine()
  await fill(user, LEATHER, 'Stock', '600')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), stock: 5 }] })
  server.use(http.get('/api/v1/observations/:oid', () => HttpResponse.error(), { once: true }))

  await user.click(button('Save'))
  expect(await bar().findByRole('alert')).toHaveTextContent('The upload was changed meanwhile, and how it is now could not be loaded.')
  expect(bar().getByText('1 change')).toBeInTheDocument()

  await user.click(button('Save'))
  await toast()
  expect(marked()).toEqual([PEARLS])
})

test('Discard drops what one had wanted too, and keeps the marks', async () => {
  const { user, backend } = await openMine()
  await fill(user, PEARLS, 'Price', '813')
  await fill(user, LEATHER, 'Stock', '600')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 }] })
  await user.click(button('Save'))
  await toast()

  await user.click(bar().getByRole('button', { name: 'Discard' }))

  noToast()
  expect(card(PEARLS).queryByText(/You had entered/)).not.toBeInTheDocument()
  expect(marked()).toEqual([PEARLS])
})

test('a price and its percentage stay together', async () => {
  const { user, backend } = await openMine()
  await fill(user, PEARLS, 'Percent', '107')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 }] })

  await user.click(button('Save'))

  expect(await card(PEARLS).findByText('You had entered price 795, percent 107.')).toBeInTheDocument()
  await user.click(card(PEARLS).getByRole('button', { name: 'Use mine' }))
  expect(card(PEARLS).getByLabelText('Price')).toHaveValue('795')
  expect(card(PEARLS).getByLabelText('Percent')).toHaveValue('107')
})

test('a stock that one does not know differs from a known one', async () => {
  const { user, backend } = await openMine()
  await user.click(button('Add a missing reading'))
  await user.selectOptions(card('New reading 1').getByLabelText('Good'), 'Cloth')
  await user.type(card('New reading 1').getByLabelText('Price'), '250')
  await adminSaves(backend, { readings: [{ city: 'Boston', item: 'Cloth', price: 250, price_pct: 100, stock: 7 }] })

  await user.click(button('Save'))

  expect(await screen.findByText('You had entered stock unknown.')).toBeInTheDocument()
  expect(within(await toast()).getByRole('alert')).not.toHaveTextContent('Your changes are saved')
})

test('the toast also names a deleted reading for which one had wanted something before', async () => {
  const { user, backend } = await openMine()
  await fill(user, PEARLS, 'Price', '813')
  await fill(user, LEATHER, 'Stock', '600')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 }] })
  await user.click(button('Save'))
  await toast()
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), delete: true }] })

  await user.click(within(await toast()).getByRole('button', { name: 'Save again' }))

  await waitFor(async () => expect(within(await toast()).getByRole('alert')).toHaveTextContent('You had changed Pearls in Boston, which is gone.'))
})

test('changes made while the page loads the upload again are compared with what they were made on', async () => {
  const { user, backend } = await openMine()
  await fill(user, LEATHER, 'Stock', '600')
  server.use(http.patch('/api/v1/observations/:oid', () => HttpResponse.error(), { once: true }))
  await user.click(button('Save'))
  await bar().findByRole('alert')
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 }] })
  const release = hold(backend, 'get')
  await user.click(bar().getByRole('button', { name: 'Discard' }))
  await fill(user, PEARLS, 'Price', '813')
  release()
  await waitFor(() => expect(card(PEARLS).getByLabelText('Price')).toHaveAccessibleDescription(/780/))

  await user.click(button('Save'))

  expect(await card(PEARLS).findByText('You had entered price 813, percent 108.')).toBeInTheDocument()
  await saved(PEARLS, /^Price 780/)
})

// ---- Deleting ----

test('changes made while the upload is being deleted do not overwrite what stopped that', async () => {
  const { user, backend } = await openMine()
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 }] })
  const release = hold(backend, 'delete')
  await user.click(button('Delete upload'))
  await user.click(button('Delete'))
  await fill(user, PEARLS, 'Price', '813')
  release()
  await toast()

  await user.click(button('Save'))

  expect(await card(PEARLS).findByText('You had entered price 813, percent 108.')).toBeInTheDocument()
  await saved(PEARLS, /^Price 780/)
})

test('an upload that was changed meanwhile is not deleted until one has seen that', async () => {
  const { user, backend, requests } = await openMine()
  await adminSaves(backend, { readings: [{ id: idOf(backend, 'Pearls'), price: 780, price_pct: 104 }] })

  await user.click(button('Delete upload'))
  await user.click(button('Delete'))

  expect(within(await toast()).getByRole('alert')).toHaveTextContent('This upload was changed meanwhile: 1 reading changed. It was not deleted.')
  expect(within(await toast()).queryByRole('button', { name: 'Save again' })).not.toBeInTheDocument()
  expect(marked()).toEqual([PEARLS])

  await user.click(button('Delete upload'))
  await user.click(button('Delete'))
  await waitFor(() => expect(location.pathname).toBe('/uploads'))
  expect(requests.filter((r) => r.method === 'DELETE')).toHaveLength(2)
})

/** Opens the page of the upload while it is waiting to be read. The returned function finishes it. */
async function openWaiting() {
  const backend = createFakeBackend()
  const upload = backend.state.observations[1]!
  const { readings } = upload
  Object.assign(upload, { status: 'queued', readings: [] })
  const { user, requests } = openPage(backend)
  await screen.findByText(/It is waiting to be read/)
  return { user, requests, finish: () => Object.assign(upload, { status: 'done', readings, version: upload.version + 1 }) }
}

test('an upload that was finished meanwhile is not deleted until one has seen its readings', async () => {
  const { user, finish } = await openWaiting()
  finish()

  await user.click(button('Delete upload'))
  await user.click(button('Delete'))

  expect(within(await toast()).getByRole('alert')).toHaveTextContent('This upload was finished meanwhile. It was not deleted.')
  expect(await screen.findByRole('listitem', { name: PEARLS })).toBeInTheDocument()
  // All of it is new, so nothing stands out.
  expect(marked()).toEqual([])
})

test('the question whether to delete an upload is about the upload as it was then', async () => {
  const { user, finish } = await openWaiting()
  await user.click(button('Delete upload'))
  finish()
  // The page behind the question learns of it, here because it is loaded again.
  fireEvent.click(screen.getByText('Check again'))
  await screen.findByRole('listitem', { name: PEARLS, hidden: true })

  await user.click(button('Delete'))

  expect(within(await toast()).getByRole('alert')).toHaveTextContent('This upload was finished meanwhile. It was not deleted.')
  expect(location.pathname).toBe(`/uploads/${UPLOAD.id}`)
})
