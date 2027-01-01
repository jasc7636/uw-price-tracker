// Correcting an upload on its page, and deleting it: its uploader and admins may.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { getResponse, http, HttpResponse } from 'msw'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createFakeBackend, type FakeBackend } from './fake/backend'
import { SEED, SEED_MEDIA } from './fake/seed'
import { loadImages } from './test/images'
import { NORTHERN } from './test/member'
import { renderApp } from './test/renderApp'
import { requestedFiles } from './test/requestedFiles'
import { recordScrolling } from './test/scrolling'
import { storeAlliances } from './test/storedAlliances'
import { storeUploads } from './test/storedUploads'
import { server } from './test/server'
import { asksBeforeClosing } from './test/tabs'
import { startAt } from './test/time'

/** Boston's Purchase tab, twice. The second one misreads Pearls, and has readings that were rejected. */
const [BOSTON, BOSTON_LATER] = SEED_MEDIA
/** A tour of several cities. */
const RECORDING = SEED_MEDIA[5]
const EDIT_TOKEN = 'uwe_boston'

/** What was scrolled to, in order. */
let scrolledTo: Element[] = []
beforeEach(() => {
  scrolledTo = recordScrolling()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

interface Options {
  /** Whether this device uploaded it. */
  uploader?: boolean
  role?: 'member' | 'admin'
  id?: string
  backend?: FakeBackend
}

/** Opens the page of an upload: as its uploader, who is a member, unless told otherwise. */
function openUpload({ uploader = true, role = 'member', id = BOSTON.id, backend = createFakeBackend() }: Options = {}) {
  storeAlliances(role === 'admin' ? { ...NORTHERN, role, token: SEED.adminToken } : NORTHERN)
  if (uploader) {
    storeUploads({ token: EDIT_TOKEN, ids: [id] })
    backend.state.tokens.set(EDIT_TOKEN, { allianceId: SEED.alliance.id, role: 'edit', covers: [id] })
  }
  return renderApp(`/uploads/${id}`, { backend })
}

/** The card of a reading. */
const card = async (name: string) => within(await screen.findByRole('listitem', { name }))
const bar = () => within(screen.getByRole('region', { name: 'Changes' }))
const save = () => bar().getByRole('button', { name: 'Save' })
const patches = (requests: Request[]) => requests.filter((r) => r.method === 'PATCH')

/** Saves the changes, and waits until the page shows the answer. */
async function saveAll(user: User) {
  await user.click(save())
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Changes' })).not.toBeInTheDocument())
}

type User = ReturnType<typeof openUpload>['user']
/** Opens the inputs of a reading with the Edit in the corner of its card. */
async function edit(user: User, reading: string) {
  await user.click((await card(reading)).getByRole('button', { name: 'Edit reading' }))
}
/** Types a value into a field of a reading, in place of what it has. Opens its inputs first when they aren't. */
async function fill(user: User, reading: string, field: string, value: string) {
  if (!(await card(reading)).queryByLabelText(field)) await edit(user, reading)
  const input = (await card(reading)).getByLabelText(field)
  await user.clear(input)
  await user.type(input, value)
}

// ---- Who may edit ----

test('a member who did not upload it can change nothing', async () => {
  openUpload({ uploader: false })

  await card('Diamonds in Boston')
  for (const name of ['Edit reading', 'Delete reading', 'Delete upload', 'Change the capture time', 'Add a missing reading']) {
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
  }
})

test('its uploader corrects a reading with the edit token, and the answer replaces the page', async () => {
  const { user, requests } = openUpload()

  await fill(user, 'Diamonds in Boston', 'Price', '1200')
  await saveAll(user)

  const diamonds = await card('Diamonds in Boston')
  expect(diamonds.getByText('Checked by uploader')).toBeInTheDocument()
  expect(diamonds.getByRole('row', { name: 'Price 1,200 1222 (102%) 96%' })).toBeInTheDocument()
  expect(patches(requests)).toHaveLength(1)
  const [sent] = patches(requests)
  expect(new URL(sent!.url).pathname).toBe(`/api/v1/observations/${BOSTON.id}`)
  expect(sent!.headers.get('Authorization')).toBe(`Bearer ${EDIT_TOKEN}`)
  expect(await sent!.json()).toEqual({ readings: [{ id: 'r_01', price: 1200, price_pct: 100 }] })
})

test('an admin edits without an edit token', async () => {
  const { user, requests } = openUpload({ uploader: false, role: 'admin' })

  await fill(user, 'Pearls in Boston', 'Stock', '7000')
  await saveAll(user)

  expect((await card('Pearls in Boston')).getByText('Checked by admin')).toBeInTheDocument()
  expect(patches(requests)[0]!.headers.get('Authorization')).toBe(`Bearer ${SEED.adminToken}`)
})

// ---- Editing ----

test('Edit opens the inputs of its reading alone, which stays in place', async () => {
  const { user } = openUpload()
  await edit(user, 'Diamonds in Boston')

  const diamonds = await card('Diamonds in Boston')
  expect(diamonds.getByLabelText('City')).toHaveFocus()
  expect((await card('Pearls in Boston')).queryByLabelText('City')).not.toBeInTheDocument()
  expect(bar().getByText('No changes yet')).toBeInTheDocument()
  // Neither the media nor the card was scrolled to.
  expect(scrolledTo).toEqual([])
  expect(location.search).toBe('?reading=r_01')

  // The next one opens too, and the first stays open.
  await edit(user, 'Pearls in Boston')
  expect((await card('Pearls in Boston')).getByLabelText('City')).toHaveFocus()
  expect(diamonds.getByLabelText('City')).toBeInTheDocument()

  await user.click(bar().getByRole('button', { name: 'Stop editing' }))
  expect((await card('Diamonds in Boston')).queryByLabelText('City')).not.toBeInTheDocument()
  expect((await card('Diamonds in Boston')).getByRole('button', { name: 'Edit reading' })).toBeInTheDocument()
})

test('changed fields say what they were, and what the OCR read stays next to each input', async () => {
  const { user } = openUpload()
  await edit(user, 'Diamonds in Boston')
  const diamonds = await card('Diamonds in Boston')
  expect(diamonds.getByLabelText('City')).toHaveValue('Boston')
  expect(diamonds.getByLabelText('Good')).toHaveValue('Diamonds')
  expect(diamonds.getByLabelText('Stock')).toHaveValue('598')
  expect(diamonds.getByLabelText('Price')).toHaveAccessibleDescription('1222 (102%) 96%')
  expect(bar().getByText('No changes yet')).toBeInTheDocument()
  expect(save()).toBeDisabled()

  await fill(user, 'Diamonds in Boston', 'Price', '1,300')
  expect(diamonds.getByLabelText('Price')).toHaveValue('1300')
  expect(diamonds.getByLabelText('Price')).toHaveAccessibleDescription('was 1,222 1222 (102%) 96%')
  expect(diamonds.getByLabelText('Stock')).toHaveAccessibleDescription('598 100%')
  expect(bar().getByText('1 change')).toBeInTheDocument()

  // The saved value again is no change.
  await fill(user, 'Diamonds in Boston', 'Price', '1222')
  expect(diamonds.getByLabelText('Price')).toHaveAccessibleDescription('1222 (102%) 96%')
  expect(bar().getByText('No changes yet')).toBeInTheDocument()
})

test('a new price brings its percentage along, which can still be changed by hand', async () => {
  const { user, requests } = openUpload()
  await edit(user, 'Diamonds in Boston')
  const diamonds = await card('Diamonds in Boston')

  // Diamonds have the base price 1200: 1300 is 108.3 %, shown as 108 %.
  await fill(user, 'Diamonds in Boston', 'Price', '1300')
  expect(diamonds.getByLabelText('Percent')).toHaveValue('108')
  expect(diamonds.getByLabelText('Percent')).toHaveAccessibleDescription(/^was 102%/)
  // Without a price the percentage stays.
  await user.clear(diamonds.getByLabelText('Price'))
  expect(diamonds.getByLabelText('Percent')).toHaveValue('108')

  await fill(user, 'Diamonds in Boston', 'Price', '1300')
  await fill(user, 'Diamonds in Boston', 'Percent', '109')
  expect(diamonds.getByLabelText('Price')).toHaveValue('1300')
  await user.click(save())

  expect(await patches(requests)[0]!.json()).toEqual({ readings: [{ id: 'r_01', price: 1300, price_pct: 109 }] })
})

test.each([
  // Both are an exact half of a percent of the base price 800, and were read off the game.
  ['812', '101'],
  ['876', '110'],
])('Porcelain at %s brings the percentage that the game shows, %s', async (price, percent) => {
  const { user } = openUpload()
  await edit(user, 'Diamonds in Boston')
  const diamonds = await card('Diamonds in Boston')
  await user.selectOptions(diamonds.getByLabelText('Good'), 'Porcelain')

  await fill(user, 'Diamonds in Boston', 'Price', price)

  expect(diamonds.getByLabelText('Percent')).toHaveValue(percent)
})

test('without a good, a new price leaves the percentage as it is', async () => {
  const { user } = openUpload({ id: BOSTON_LATER.id })
  const [closed] = await screen.findAllByRole('listitem', { name: 'Unknown good in Boston' })
  await user.click(within(closed!).getByRole('button', { name: 'Edit reading' }))
  const [unknown] = screen.getAllByRole('listitem', { name: 'Unknown good in Boston' })
  const before = within(unknown!).getByLabelText<HTMLInputElement>('Percent').value

  await user.type(within(unknown!).getByLabelText('Price'), '5')

  expect(within(unknown!).getByLabelText('Percent')).toHaveValue(before)
})

test('city and good are chosen from the names of the game', async () => {
  const { user, requests } = openUpload({ id: BOSTON_LATER.id })
  const [closed] = await screen.findAllByRole('listitem', { name: 'Unknown good in Boston' })
  await user.click(within(closed!).getByRole('button', { name: 'Edit reading' }))
  const [unknown] = screen.getAllByRole('listitem', { name: 'Unknown good in Boston' })
  const good = within(unknown!).getByLabelText('Good')
  expect(within(good).getAllByRole('option')).toHaveLength(21)
  // Chosen by mistake, it can be taken back.
  await user.selectOptions(good, 'Pearls')
  await user.selectOptions(good, 'Choose…')
  expect(bar().getByText('No changes yet')).toBeInTheDocument()
  expect(within(within(unknown!).getByLabelText('City')).getAllByRole('option')).toHaveLength(41)
  expect(good).toHaveDisplayValue('Choose…')

  await user.selectOptions(good, 'Diamonds')
  await saveAll(user)

  // It counts now.
  expect((await card('Diamonds in Boston')).getByText('Agrees with the price')).toBeInTheDocument()
  expect(await patches(requests)[0]!.json()).toEqual({ readings: [{ id: 'r_01', item: 'Diamonds' }] })
})

test('the stock can be set to sold out, and to unknown', async () => {
  const { user, requests } = openUpload()
  await edit(user, 'Diamonds in Boston')
  await edit(user, 'Leather in Boston')
  const diamonds = await card('Diamonds in Boston')
  const leather = await card('Leather in Boston')
  expect(leather.getByRole('button', { name: 'Sold out' })).toHaveAttribute('aria-pressed', 'true')

  await user.click(diamonds.getByRole('button', { name: 'Sold out' }))
  await user.click(leather.getByRole('button', { name: 'Unknown' }))

  expect(diamonds.getByLabelText('Stock')).toHaveValue('0')
  expect(leather.getByLabelText('Stock')).toHaveValue('')
  await saveAll(user)
  expect((await card('Diamonds in Boston')).getByRole('row', { name: /^Stock Sold out/ })).toBeInTheDocument()
  expect(await patches(requests)[0]!.json()).toEqual({
    readings: [
      { id: 'r_01', stock: 0 },
      { id: 'r_09', stock: null },
    ],
  })
})

test('an input selects its reading, but only the name of the reading leads to the media', async () => {
  const { user } = openUpload()
  await edit(user, 'Pearls in Boston')
  const pearls = await card('Pearls in Boston')

  await user.click(pearls.getByLabelText('Price'))
  expect(location.search).toBe('?reading=r_05')
  expect(scrolledTo).toEqual([])

  await user.click(pearls.getByRole('button', { name: 'Pearls in Boston' }))
  expect(scrolledTo).toEqual([screen.getByRole('region', { name: 'Media' })])
})

test("a recording's card stays in the group of its saved city until the changes are saved", async () => {
  const { user } = openUpload({ id: RECORDING.id })
  await edit(user, 'Diamonds in Basrah')
  const inGroup = (city: string) => within(screen.getByRole('region', { name: city })).queryAllByRole('listitem', { name: /^Diamonds in / })
  expect(inGroup('Athens')).toHaveLength(0)

  await user.selectOptions((await card('Diamonds in Basrah')).getByLabelText('City'), 'Athens')
  expect(inGroup('Basrah')).toHaveLength(1)
  expect(inGroup('Athens')).toHaveLength(0)

  await saveAll(user)
  expect(inGroup('Basrah')).toHaveLength(0)
  expect(inGroup('Athens')).toHaveLength(1)
})

test('a card that is being edited or deleted keeps the times of its frames', async () => {
  loadImages()
  const { user, requests } = openUpload({ id: RECORDING.id })
  await edit(user, 'Fish in Basrah')
  await edit(user, 'Alcohol in Basrah')
  await user.click((await card('Fish in Basrah')).getByLabelText('Price'))
  const frames = within(screen.getByRole('group', { name: 'Frames' }))
  await user.click(frames.getByRole('button', { name: /^0:16\.5/ }))

  await user.click((await card('Alcohol in Basrah')).getByRole('button', { name: 'Open the frame at 0:30.5' }))

  expect(frames.getByRole('button', { current: true })).toHaveTextContent('0:30.5')
  expect(location.search).toBe('?reading=r_002')
  // It didn't go by the reading's first frame.
  expect(requestedFiles(requests)).toEqual(['frames/2733', 'frames/11500', 'frames/2733', 'frames/11500', 'frames/16500', 'frames/30500'])

  await user.click((await card('Alcohol in Basrah')).getByRole('button', { name: 'Delete reading' }))
  await user.click((await card('Alcohol in Basrah')).getByRole('button', { name: 'Open the frame at 0:02.7' }))
  expect(frames.getByRole('button', { current: true })).toHaveTextContent('0:02.7')
})

test('a draft with one change, one deletion and one addition is one PATCH with three entries', async () => {
  const { user, requests } = openUpload()
  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  await user.click((await card('Bananas in Boston')).getByRole('button', { name: 'Delete reading' }))
  await user.click(await screen.findByRole('button', { name: 'Add a missing reading' }))
  // The whole upload is of Boston.
  expect((await card('New reading 1')).getByLabelText('City')).toHaveValue('Boston')
  expect((await card('New reading 1')).getByLabelText('Good')).toHaveFocus()
  await user.selectOptions((await card('New reading 1')).getByLabelText('Good'), 'Tin')
  // Tin has the base price 350.
  await fill(user, 'New reading 1', 'Price', '350')
  expect((await card('New reading 1')).getByLabelText('Percent')).toHaveValue('100')
  expect(bar().getByText('3 changes')).toBeInTheDocument()

  await saveAll(user)

  const tin = await card('Tin in Boston')
  expect(tin.getByText('Added by hand')).toBeInTheDocument()
  expect(tin.getByRole('row', { name: /^Stock Unknown/ })).toBeInTheDocument()
  expect(screen.queryByRole('listitem', { name: 'Bananas in Boston' })).not.toBeInTheDocument()
  expect(patches(requests)).toHaveLength(1)
  expect(await patches(requests)[0]!.json()).toEqual({
    readings: [
      { id: 'r_01', stock: 600 },
      { id: 'r_02', delete: true },
      { city: 'Boston', item: 'Tin', price: 350, price_pct: 100, stock: null },
    ],
  })
})

test('a deleted reading is struck through until it is saved, and can be restored with its changes', async () => {
  const { user } = openUpload()
  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  const diamonds = await card('Diamonds in Boston')

  await user.click(diamonds.getByRole('button', { name: 'Delete reading' }))
  expect(diamonds.getAllByRole('deletion')[0]).toHaveTextContent('Diamonds in Boston')
  expect(diamonds.queryByLabelText('Stock')).not.toBeInTheDocument()
  expect(diamonds.getByRole('button', { name: 'Restore' })).toHaveFocus()
  expect(bar().getByText('1 change')).toBeInTheDocument()

  await user.click(diamonds.getByRole('button', { name: 'Restore' }))
  expect(diamonds.queryByRole('deletion')).not.toBeInTheDocument()
  expect(diamonds.getByLabelText('Stock')).toHaveValue('600')
  expect(diamonds.getByRole('button', { name: 'Delete reading' })).toHaveFocus()
})

test('Delete in the corner of a card that is not open deletes it with the next save, without opening it', async () => {
  const { user, requests } = openUpload()
  const pearls = () => card('Pearls in Boston')

  await user.click((await pearls()).getByRole('button', { name: 'Delete reading' }))
  expect((await pearls()).getAllByRole('deletion')[0]).toHaveTextContent('Pearls in Boston')
  expect(bar().getByText('1 change')).toBeInTheDocument()
  expect(scrolledTo).toEqual([])

  // Restored, it is as before: not open.
  await user.click((await pearls()).getByRole('button', { name: 'Restore' }))
  expect((await pearls()).queryByLabelText('Stock')).not.toBeInTheDocument()
  expect((await pearls()).getByRole('button', { name: 'Edit reading' })).toHaveFocus()
  expect(bar().getByText('No changes yet')).toBeInTheDocument()

  await user.click((await pearls()).getByRole('button', { name: 'Delete reading' }))
  await saveAll(user)
  expect(screen.queryByRole('listitem', { name: 'Pearls in Boston' })).not.toBeInTheDocument()
  expect(await patches(requests)[0]!.json()).toEqual({ readings: [{ id: 'r_05', delete: true }] })
})

test('an added reading can be removed again, and Discard drops every change', async () => {
  const { user, requests } = openUpload()
  await user.click(await screen.findByRole('button', { name: 'Add a missing reading' }))
  await user.click((await card('New reading 1')).getByRole('button', { name: 'Remove' }))
  expect(bar().getByText('No changes yet')).toBeInTheDocument()

  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  await user.click(bar().getByRole('button', { name: 'Discard' }))

  expect((await card('Diamonds in Boston')).getByRole('row', { name: 'Stock 598 598 100%' })).toBeInTheDocument()
  await edit(user, 'Diamonds in Boston')
  expect((await card('Diamonds in Boston')).getByLabelText('Stock')).toHaveValue('598')
  expect(patches(requests)).toHaveLength(0)
})

// ---- Confirming ----

/** The buttons of all cards that confirm a reading. */
const confirmButtons = () => screen.queryAllByRole('button', { name: 'Confirm values' })
const CONFIRMED = 'Confirmed when you save.'
/** What is sent to confirm Pearls in the second screenshot: the values it has, unless somebody has edited it. */
const SAME_PEARLS = { id: 'r_05', city: 'Boston', item: 'Pearls', price: 795, price_pct: 106, stock: 7465, if_unedited: true }

test('"Confirm values" is there while the upload is edited, and only for a reading that disagrees', async () => {
  const { user } = openUpload({ id: BOSTON_LATER.id })
  expect((await card('Pearls in Boston')).getByText('Disagrees with the price')).toBeInTheDocument()
  expect(confirmButtons()).toHaveLength(0)

  // The others agree or were rejected.
  await edit(user, 'Leather in Boston')
  expect(confirmButtons()).toEqual([(await card('Pearls in Boston')).getByRole('button', { name: 'Confirm values' })])
  // Also when its inputs are open.
  await edit(user, 'Pearls in Boston')
  expect(confirmButtons()).toEqual([(await card('Pearls in Boston')).getByRole('button', { name: 'Confirm values' })])

  await user.click(bar().getByRole('button', { name: 'Stop editing' }))
  expect(confirmButtons()).toHaveLength(0)
})

test('a reading that was edited and still disagrees can not be confirmed', async () => {
  const backend = createFakeBackend()
  const pearls = backend.state.observations.slice(0, 2).map((o) => o.readings.find((r) => r.item?.value === 'Pearls')!)
  Object.assign(pearls[0]!, { edited_by: 'admin', edited_at: new Date().toISOString() })
  Object.assign(pearls[1]!, { edited_by: 'uploader', edited_at: new Date().toISOString() })
  const { user } = openUpload({ id: BOSTON_LATER.id, backend })

  await edit(user, 'Pearls in Boston')

  expect((await card('Pearls in Boston')).getByText('Disagrees with the price')).toBeInTheDocument()
  expect(confirmButtons()).toHaveLength(0)
})

test('a confirmation is one change that can be undone, and is saved with the values the reading has', async () => {
  const { user, requests } = openUpload({ id: BOSTON_LATER.id })
  await edit(user, 'Leather in Boston')
  const pearls = await card('Pearls in Boston')

  await user.click(pearls.getByRole('button', { name: 'Confirm values' }))
  expect(pearls.getByText(CONFIRMED)).toBeInTheDocument()
  expect(bar().getByText('1 change')).toBeInTheDocument()
  expect(pearls.getByRole('button', { name: 'Undo' })).toHaveFocus()
  // It opened no inputs, and didn't select the reading.
  expect(pearls.queryByLabelText('Price')).not.toBeInTheDocument()
  expect(scrolledTo).toEqual([])
  expect(patches(requests)).toHaveLength(0)

  await user.click(pearls.getByRole('button', { name: 'Undo' }))
  expect(pearls.queryByText(CONFIRMED)).not.toBeInTheDocument()
  expect(bar().getByText('No changes yet')).toBeInTheDocument()
  expect(pearls.getByRole('button', { name: 'Confirm values' })).toHaveFocus()

  await user.click(pearls.getByRole('button', { name: 'Confirm values' }))
  await saveAll(user)

  const confirmed = await card('Pearls in Boston')
  expect(confirmed.getByText('Checked by uploader')).toBeInTheDocument()
  expect(confirmed.getByText('Agrees with the price')).toBeInTheDocument()
  expect(confirmed.getByRole('row', { name: /^Price 795 795 \(106%\)/ })).toBeInTheDocument()
  expect(await patches(requests)[0]!.json()).toEqual({ readings: [SAME_PEARLS] })
})

test("a confirmation doesn't overwrite what somebody else has corrected meanwhile, and the other changes stay", async () => {
  const { user, backend, requests } = openUpload({ id: BOSTON_LATER.id })
  await fill(user, 'Leather in Boston', 'Stock', '600')
  await user.click((await card('Pearls in Boston')).getByRole('button', { name: 'Confirm values' }))
  const pearls = backend.state.observations[1]!.readings.find((r) => r.id === 'r_05')!
  Object.assign(pearls, { price: { ...pearls.price, value: 780 }, price_pct: { ...pearls.price_pct, value: 104 } })
  Object.assign(pearls, { edited_by: 'admin', edited_at: new Date().toISOString() })

  await user.click(save())

  expect(await bar().findByRole('alert')).toHaveTextContent('Nothing was saved: someone else has edited a reading that you wanted to confirm.')
  const now = await card('Pearls in Boston')
  expect(await now.findByText('Checked by admin')).toBeInTheDocument()
  expect(now.getByRole('row', { name: /^Price 780/ })).toBeInTheDocument()
  expect(now.queryByText(CONFIRMED)).not.toBeInTheDocument()
  expect(bar().getByText('1 change')).toBeInTheDocument()

  await saveAll(user)
  expect(await patches(requests)[1]!.json()).toEqual({ readings: [{ id: expect.any(String), stock: 600 }] })
  expect((await card('Leather in Boston')).getByRole('row', { name: /^Stock 600/ })).toBeInTheDocument()
  expect((await card('Pearls in Boston')).getByRole('row', { name: /^Price 780/ })).toBeInTheDocument()
})

test('a reading whose values are changed as well is corrected, not confirmed', async () => {
  const { user, requests } = openUpload({ id: BOSTON_LATER.id })
  await edit(user, 'Pearls in Boston')
  const pearls = await card('Pearls in Boston')
  await user.click(pearls.getByRole('button', { name: 'Confirm values' }))

  await fill(user, 'Pearls in Boston', 'Stock', '7000')
  expect(pearls.queryByText(CONFIRMED)).not.toBeInTheDocument()
  expect(confirmButtons()).toHaveLength(0)
  expect(pearls.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  expect(bar().getByText('1 change')).toBeInTheDocument()

  // With its saved value again, it is confirmed as before.
  await fill(user, 'Pearls in Boston', 'Stock', '7465')
  expect(pearls.getByText(CONFIRMED)).toBeInTheDocument()
  expect(bar().getByText('1 change')).toBeInTheDocument()

  await fill(user, 'Pearls in Boston', 'Stock', '7000')
  await saveAll(user)
  expect(await patches(requests)[0]!.json()).toEqual({ readings: [{ id: 'r_05', stock: 7000 }] })
})

test('a confirmed reading that is deleted is only deleted, and restored it is confirmed again', async () => {
  const { user, requests } = openUpload({ id: BOSTON_LATER.id })
  await edit(user, 'Pearls in Boston')
  const pearls = await card('Pearls in Boston')
  await user.click(pearls.getByRole('button', { name: 'Confirm values' }))

  await user.click(pearls.getByRole('button', { name: 'Delete reading' }))
  expect(bar().getByText('1 change')).toBeInTheDocument()
  expect(pearls.queryByText(CONFIRMED)).not.toBeInTheDocument()
  await user.click(pearls.getByRole('button', { name: 'Restore' }))
  expect(pearls.getByText(CONFIRMED)).toBeInTheDocument()
  expect(pearls.getByRole('button', { name: 'Delete reading' })).toHaveFocus()

  await user.click(pearls.getByRole('button', { name: 'Delete reading' }))
  await saveAll(user)
  expect(await patches(requests)[0]!.json()).toEqual({ readings: [{ id: 'r_05', delete: true }] })
})

test('a confirmation that is refused says why on its card', async () => {
  const { user, backend } = openUpload({ id: BOSTON_LATER.id })
  await edit(user, 'Leather in Boston')
  await user.click((await card('Pearls in Boston')).getByRole('button', { name: 'Confirm values' }))
  const stored = backend.state.observations[1]!
  stored.readings = stored.readings.filter((r) => r.id !== 'r_05')

  await user.click(save())

  expect(await (await card('Pearls in Boston')).findByRole('alert')).toHaveTextContent('has no reading "r_05"')
  expect(bar().getByText('1 change')).toBeInTheDocument()
})

// ---- What the server refuses ----

test('a 422 is shown on its field, and the changes are kept', async () => {
  const { user, requests } = openUpload()
  await fill(user, 'Agate in Boston', 'Stock', '7')
  await fill(user, 'Diamonds in Boston', 'Price', '1300')
  await fill(user, 'Diamonds in Boston', 'Percent', '102')

  await user.click(save())

  const price = (await card('Diamonds in Boston')).getByLabelText('Price')
  await waitFor(() => expect(price).toBeInvalid())
  expect(price).toHaveAccessibleDescription(/The price 1300 is 108 % of the base price 1200 of Diamonds, not 102 %\.$/)
  expect(price).toHaveValue('1300')
  expect((await card('Agate in Boston')).getByLabelText('Stock')).toBeValid()
  expect(bar().getByRole('alert')).toHaveTextContent('Nothing was saved: some values are not right.')
  expect(bar().getByText('2 changes')).toBeInTheDocument()
  // It may be far from the bar.
  expect(scrolledTo).toEqual([screen.getByRole('listitem', { name: 'Diamonds in Boston' })])

  await fill(user, 'Diamonds in Boston', 'Percent', '108')
  expect(price).toBeValid()
  await saveAll(user)
  expect(patches(requests)).toHaveLength(2)
  expect((await card('Diamonds in Boston')).getByRole('row', { name: /^Price 1,300/ })).toBeInTheDocument()
})

test('an error of an added reading is shown on that one', async () => {
  const { user } = openUpload()
  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  await user.click(await screen.findByRole('button', { name: 'Add a missing reading' }))
  await user.selectOptions((await card('New reading 1')).getByLabelText('Good'), 'Tin')
  await fill(user, 'New reading 1', 'Price', '350')
  await fill(user, 'New reading 1', 'Percent', '120')

  await user.click(save())

  const percent = (await card('New reading 1')).getByLabelText('Percent')
  await waitFor(() => expect(percent).toHaveAccessibleDescription(/outside the plausible/))
})

test('a 400 and an error of a whole reading are shown too', async () => {
  const backend = createFakeBackend()
  const errors = [
    { pointer: '/readings/0/id', detail: 'The observation has no reading "r_01".' },
    { pointer: '/readings', detail: 'Too many readings.' },
  ]
  backend.handlers.unshift(
    http.patch('/api/v1/observations/:oid', () =>
      HttpResponse.json({ type: '/problems/bad-request', title: 'Bad Request', status: 400, errors }, { status: 400, headers: { 'Content-Type': 'application/problem+json' } }),
    ),
  )
  const { user } = openUpload({ backend })
  await fill(user, 'Diamonds in Boston', 'Stock', '600')

  await user.click(save())

  expect(await bar().findByRole('alert')).toHaveTextContent('Too many readings.')
  expect((await card('Diamonds in Boston')).getByRole('alert')).toHaveTextContent('The observation has no reading "r_01".')
})

test('values that are missing are asked for before anything is sent', async () => {
  const { user, requests } = openUpload()
  await edit(user, 'Diamonds in Boston')
  await user.clear((await card('Diamonds in Boston')).getByLabelText('Price'))
  await user.click(await screen.findByRole('button', { name: 'Add a missing reading' }))

  await user.click(save())

  expect((await card('Diamonds in Boston')).getByLabelText('Price')).toHaveAccessibleDescription(/Price is missing\.$/)
  const added = await card('New reading 1')
  for (const [field, message] of [['Good', 'Good is missing.'], ['Price', 'Price is missing.'], ['Percent', 'Percent is missing.']] as const) {
    expect(added.getByLabelText(field)).toHaveAccessibleDescription(message)
  }
  expect(added.getByLabelText('Stock')).toBeValid()
  expect(patches(requests)).toHaveLength(0)
})

test('when the server can not be reached, the changes are kept to try again', async () => {
  const backend = createFakeBackend()
  backend.handlers.unshift(http.patch('/api/v1/observations/:oid', () => HttpResponse.error(), { once: true }))
  const { user } = openUpload({ backend })
  await fill(user, 'Diamonds in Boston', 'Stock', '600')

  await user.click(save())
  expect(await bar().findByRole('alert')).toHaveTextContent('The server did not answer.')

  await saveAll(user)
  expect((await card('Diamonds in Boston')).getByRole('row', { name: /^Stock 600/ })).toBeInTheDocument()
})

test('changes that were saved without an answer are not saved twice', async () => {
  const backend = createFakeBackend()
  const { user, requests } = openUpload({ backend })
  await user.click(await screen.findByRole('button', { name: 'Add a missing reading' }))
  await user.selectOptions((await card('New reading 1')).getByLabelText('Good'), 'Tin')
  await fill(user, 'New reading 1', 'Price', '350')
  // The request arrives, but its answer gets lost.
  server.use(
    http.patch('/api/v1/observations/:oid', async ({ request }) => {
      await getResponse(backend.handlers, request)
      return HttpResponse.error()
    }),
  )
  await user.click(save())
  await bar().findByRole('alert')

  await saveAll(user)

  expect(screen.getAllByRole('listitem', { name: 'Tin in Boston' })).toHaveLength(1)
  expect(screen.getByText(/The upload has changed since/)).toBeInTheDocument()
  expect(patches(requests)).toHaveLength(1)
})

test('after changes were refused, Discard shows the upload as it is now', async () => {
  const { user, backend } = openUpload()
  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  backend.state.observations[0]!.readings.shift()
  await user.click(save())
  expect(await (await card('Diamonds in Boston')).findByRole('alert')).toHaveTextContent('has no reading "r_01"')

  await user.click(bar().getByRole('button', { name: 'Discard' }))

  await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Diamonds in Boston' })).not.toBeInTheDocument())
})

test('an upload that was deleted in the meantime says so', async () => {
  const { user, backend } = openUpload()
  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  backend.state.observations.shift()

  await user.click(save())

  expect(await screen.findByRole('heading', { level: 1, name: 'Upload not found' })).toBeInTheDocument()
  expect(localStorage.getItem('uw.editTokens')).toBe('[]')
})

test.each(['queued', 'processing'] as const)('while it is %s, it can not be edited yet', async (status) => {
  const backend = createFakeBackend()
  Object.assign(backend.state.observations[0]!, { status, readings: [] })
  openUpload({ backend })

  const time = await screen.findByRole('button', { name: 'Change the capture time' })
  expect(time).toBeDisabled()
  expect(time).toHaveAccessibleDescription('Editable once processing is done')
  expect(screen.queryByRole('button', { name: 'Add a missing reading' })).not.toBeInTheDocument()
})

test('a 409 leads to the same state, until the upload was read', async () => {
  const { user, backend } = openUpload()
  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  const [upload] = backend.state.observations
  upload!.status = 'processing'

  await user.click(save())

  expect(await screen.findByText(/being processed again/)).toBeInTheDocument()
  const editDiamonds = (await card('Diamonds in Boston')).getByRole('button', { name: 'Edit reading' })
  expect(editDiamonds).toBeDisabled()
  expect(editDiamonds).toHaveAccessibleDescription('Editable once processing is done')
  // It is being processed: nothing is added until it is done.
  expect(screen.queryByRole('button', { name: 'Add a missing reading' })).not.toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Changes' })).not.toBeInTheDocument()

  upload!.status = 'done'
  await user.click(await screen.findByRole('button', { name: 'Check again' }))
  await waitFor(async () => expect((await card('Diamonds in Boston')).getByRole('button', { name: 'Edit reading' })).toBeEnabled())
  // What became of the changes stays until the next ones.
  await edit(user, 'Diamonds in Boston')
  expect(screen.queryByText(/being processed again/)).not.toBeInTheDocument()
})

test('after a 409, the upload can be checked again when it could not be loaded', async () => {
  const { user, backend } = openUpload()
  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  backend.state.observations[0]!.status = 'processing'
  server.use(http.get('/api/v1/observations/:oid', () => HttpResponse.error(), { once: true }))
  await user.click(save())
  expect(await screen.findByRole('button', { name: 'Add a missing reading' })).toBeDisabled()

  backend.state.observations[0]!.status = 'done'
  await user.click(screen.getByRole('button', { name: 'Check again' }))

  await waitFor(() => expect(screen.getByRole('button', { name: 'Add a missing reading' })).toBeEnabled())
})

// ---- The capture time ----

/** A time as the input for it holds it: in the local time zone, to the minute. */
const local = (utc: string) => new Date(utc).toLocaleString('sv-SE').slice(0, 16).replace(' ', 'T')
const captureTime = () => screen.getByLabelText<HTMLInputElement>('Captured')
/** Opens the page of an upload, and the input of its capture time. */
async function editCaptureTime() {
  const app = openUpload()
  await app.user.click(await screen.findByRole('button', { name: 'Change the capture time' }))
  return app
}

test('the capture time is corrected, with a warning when that moves the readings into another cycle', async () => {
  // The cycle runs from 11:00 to 14:00 UTC; the screenshot was taken at 11:10.
  startAt('2026-12-01T12:30:00Z')
  const { user, requests } = await editCaptureTime()
  expect(captureTime()).toHaveValue(local('2026-12-01T11:10:00Z'))
  expect(captureTime()).toHaveFocus()
  expect(bar().getByText('No changes yet')).toBeInTheDocument()

  fireEvent.change(captureTime(), { target: { value: local('2026-12-01T11:00:00Z') } })
  expect(bar().getByText('1 change')).toBeInTheDocument()
  expect(captureTime()).toHaveAccessibleDescription(/^was 1 Dec/)
  expect(screen.queryByText(/price cycle/)).not.toBeInTheDocument()

  fireEvent.change(captureTime(), { target: { value: local('2026-12-01T10:59:00Z') } })
  expect(screen.getByText(/moves the readings into an earlier price cycle/)).toBeInTheDocument()

  await saveAll(user)
  expect((await card('Diamonds in Boston')).getByText('From an earlier cycle')).toBeInTheDocument()
  expect(await patches(requests)[0]!.json()).toEqual({ captured_at: '2026-12-01T10:59:00.000Z' })

  await user.click(screen.getByRole('button', { name: 'Change the capture time' }))
  fireEvent.change(captureTime(), { target: { value: local('2026-12-01T11:05:00Z') } })
  expect(screen.getByText(/moves the readings into the current price cycle/)).toBeInTheDocument()
})

test('the cycle of the evening lasts until the next morning', async () => {
  startAt('2026-12-02T07:30:00Z')
  await editCaptureTime()
  expect(captureTime()).toHaveValue(local('2026-12-01T21:22:00Z'))

  fireEvent.change(captureTime(), { target: { value: local('2026-12-01T20:00:00Z') } })
  expect(screen.queryByText(/price cycle/)).not.toBeInTheDocument()
  fireEvent.change(captureTime(), { target: { value: local('2026-12-01T19:59:00Z') } })
  expect(screen.getByText(/an earlier price cycle/)).toBeInTheDocument()

  // The server refuses a time after the upload: it moves nothing.
  fireEvent.change(captureTime(), { target: { value: local('2026-12-03T10:00:00Z') } })
  expect(screen.queryByText(/price cycle/)).not.toBeInTheDocument()
})

test('a capture time the server refuses, or none, is shown on its input', async () => {
  startAt('2026-12-01T12:30:00Z')
  const { user, requests } = await editCaptureTime()

  fireEvent.change(captureTime(), { target: { value: '' } })
  await user.click(save())
  expect(captureTime()).toHaveAccessibleDescription(/The capture time is missing\.$/)
  expect(patches(requests)).toHaveLength(0)

  fireEvent.change(captureTime(), { target: { value: local('2026-12-01T12:29:00Z') } })
  expect(captureTime()).not.toHaveAttribute('aria-invalid')
  await user.click(save())
  await waitFor(() => expect(captureTime()).toHaveAccessibleDescription(/must lie between/))
})

// ---- Leaving with unsaved changes ----

/** Asks to close the tab, and returns whether the browser would ask the user first. */
const question = () => screen.findByRole('alertdialog', { name: 'Leave without saving?' })

test('leaving with unsaved changes asks first, in the app and when the tab is closed', async () => {
  const { user } = openUpload()
  expect(asksBeforeClosing()).toBe(false)
  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  expect(asksBeforeClosing()).toBe(true)

  await user.click(screen.getByRole('link', { name: 'Map' }))
  await user.click(within(await question()).getByRole('button', { name: 'Stay' }))
  expect(location.pathname).toBe(`/uploads/${BOSTON.id}`)
  expect((await card('Diamonds in Boston')).getByLabelText('Stock')).toHaveValue('600')

  await user.click(screen.getByRole('link', { name: 'Map' }))
  await user.click(within(await question()).getByRole('button', { name: 'Leave' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Map' })).toBeInTheDocument()
  expect(asksBeforeClosing()).toBe(false)
})

test('Back with unsaved changes asks first, and then goes back', async () => {
  const { user } = openUpload()
  await card('Diamonds in Boston')
  await user.click(screen.getByRole('link', { name: 'Uploads' }))
  await user.click(await screen.findByRole('link', { name: BOSTON.file }))
  // This selects the reading too, which changes the address.
  await fill(user, 'Diamonds in Boston', 'Stock', '600')

  history.back()
  await user.click(within(await question()).getByRole('button', { name: 'Stay' }))
  expect(location.pathname + location.search).toBe(`/uploads/${BOSTON.id}?reading=r_01`)
  expect((await card('Diamonds in Boston')).getByLabelText('Stock')).toHaveValue('600')

  history.back()
  await user.click(within(await question()).getByRole('button', { name: 'Leave' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Uploads' })).toBeInTheDocument()
  expect(location.pathname).toBe('/uploads')
})

test('switching the alliance and uploading leave the page too', async () => {
  const second = { ...NORTHERN, allianceId: SEED.secondAlliance.id, name: SEED.secondAlliance.name, token: SEED.secondMemberToken }
  const backend = createFakeBackend()
  storeAlliances({ ...NORTHERN, role: 'admin', token: SEED.adminToken }, second)
  const { user } = renderApp(`/uploads/${BOSTON.id}`, { backend })
  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  const picked = vi.spyOn(screen.getByLabelText('Screenshots and recordings to upload'), 'click')

  await user.click(screen.getByRole('button', { name: 'Upload screenshots' }))
  await user.click(within(await question()).getByRole('button', { name: 'Stay' }))
  expect(picked).not.toHaveBeenCalled()

  await user.click(screen.getByRole('combobox', { name: 'Alliance' }))
  await user.click(screen.getByRole('option', { name: 'Southern Cross' }))
  await user.click(within(await question()).getByRole('button', { name: 'Leave' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Upload not found' })).toBeInTheDocument()
})

test('without changes, and after they were saved or discarded, leaving asks nothing', async () => {
  const { user } = openUpload()
  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  await saveAll(user)
  expect(asksBeforeClosing()).toBe(false)

  await fill(user, 'Diamonds in Boston', 'Stock', '601')
  await user.click(bar().getByRole('button', { name: 'Discard' }))
  await user.click(screen.getByRole('link', { name: 'Map' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Map' })).toBeInTheDocument()
})

// ---- Deleting the upload ----

const confirmDelete = async (user: User) => {
  await user.click(await screen.findByRole('button', { name: 'Delete upload' }))
  return within(await screen.findByRole('alertdialog', { name: 'Delete this upload?' }))
}
const deletions = (requests: Request[]) => requests.filter((r) => r.method === 'DELETE')

test('deleting the upload asks first, forgets its edit token and leads to the list', async () => {
  const { user, requests } = openUpload()

  await user.click((await confirmDelete(user)).getByRole('button', { name: 'Cancel' }))
  expect(deletions(requests)).toHaveLength(0)
  await user.click((await confirmDelete(user)).getByRole('button', { name: 'Delete' }))

  expect(await screen.findByRole('heading', { level: 1, name: 'Uploads' })).toBeInTheDocument()
  expect(location.pathname).toBe('/uploads')
  expect(deletions(requests)).toHaveLength(1)
  expect(new URL(deletions(requests)[0]!.url).pathname).toBe(`/api/v1/observations/${BOSTON.id}`)
  expect(deletions(requests)[0]!.headers.get('Authorization')).toBe(`Bearer ${EDIT_TOKEN}`)
  expect(localStorage.getItem('uw.editTokens')).toBe('[]')
  expect(screen.queryByRole('link', { name: BOSTON.file })).not.toBeInTheDocument()
})

test('the upload is deleted with the button next to its name, which waits while there are changes', async () => {
  const { user } = openUpload()
  const heading = await screen.findByRole('heading', { level: 1, name: BOSTON.file })
  const remove = within(heading.closest('header')!).getByRole('button', { name: 'Delete upload' })
  expect(remove).toBeEnabled()

  await fill(user, 'Diamonds in Boston', 'Stock', '600')
  expect(remove).toBeDisabled()

  await user.click(bar().getByRole('button', { name: 'Discard' }))
  expect(remove).toBeEnabled()
})

test('an upload that could not be deleted stays, and says so', async () => {
  const backend = createFakeBackend()
  backend.handlers.unshift(http.delete('/api/v1/observations/:oid', () => HttpResponse.error(), { once: true }))
  const { user } = openUpload({ uploader: false, role: 'admin', backend })

  await user.click((await confirmDelete(user)).getByRole('button', { name: 'Delete' }))
  expect(await screen.findByText('The upload could not be deleted. Try again.')).toBeInTheDocument()

  await user.click((await confirmDelete(user)).getByRole('button', { name: 'Delete' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Uploads' })).toBeInTheDocument()
})
