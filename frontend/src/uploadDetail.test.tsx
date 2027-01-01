// The page of one upload: its media next to the readings taken from it.
import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createFakeBackend } from './fake/backend'
import { SEED_MEDIA } from './fake/seed'
import type { StoredObservation } from './fake/state'
import { loadImages } from './test/images'
import { openAsMember } from './test/member'
import { requestedFiles } from './test/requestedFiles'
import { recordScrolling } from './test/scrolling'
import { storeUploads } from './test/storedUploads'
import { passSeconds, startAt } from './test/time'

/** Boston's Purchase tab, twice. The second one misreads Pearls and has cards that are cut off. */
const [BOSTON, BOSTON_LATER] = SEED_MEDIA
/**
 * A tour of several cities, with 27 kept frames. Alcohol in Basrah (r_002) is on two of them, at 0:02.7 and 0:30.5.
 * So are Carpets (r_001) and Medicine (r_004), but the stock of Carpets can only be read on the second one, and that
 * of Medicine on the first.
 */
const RECORDING = SEED_MEDIA[5]
const WITHOUT_KNOWN_SCREEN = SEED_MEDIA[6]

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

/** The card of a reading, once the upload is loaded. */
const card = async (name: string) => within(await screen.findByRole('listitem', { name }))

// ---- The upload and its readings ----

test('an upload shows its file, kind, status, language, times, cities and screens', async () => {
  openAsMember(`/uploads/${BOSTON.id}`)

  expect(await screen.findByRole('heading', { level: 1, name: BOSTON.file })).toBeInTheDocument()
  const about = within(screen.getByRole('region', { name: 'About this upload' }))
  expect(about.getByText('Screenshot')).toBeInTheDocument()
  expect(about.getByText('Done')).toBeInTheDocument()
  expect(about.getByText('English')).toBeInTheDocument()
  expect(about.getByText(/^uploaded \d+ \w+.* · captured \d+ \w+/)).toBeInTheDocument()
  expect(about.getByText('Boston')).toBeInTheDocument()
  expect(about.getByText('Purchase tab')).toBeInTheDocument()
})

test('a reading shows its values, with what the OCR read and how sure it was', async () => {
  openAsMember(`/uploads/${BOSTON.id}`)

  const diamonds = await card('Diamonds in Boston')
  expect(diamonds.getByRole('row', { name: 'City Boston Boston 97%' })).toBeInTheDocument()
  expect(diamonds.getByRole('row', { name: 'Good Diamonds Diamonds | 72%' })).toBeInTheDocument()
  expect(diamonds.getByRole('row', { name: 'Price 1,222 1222 (102%) 96%' })).toBeInTheDocument()
  expect(diamonds.getByRole('row', { name: 'Percent 102% 1222 (102%) 96%' })).toBeInTheDocument()
  expect(diamonds.getByRole('row', { name: 'Stock 598 598 100%' })).toBeInTheDocument()
  expect(diamonds.getByText('Agrees with the price')).toBeInTheDocument()
  expect(diamonds.getByText(/^engines disagree: tessdata_fast read/)).toBeInTheDocument()
})

test('an upload the alliance does not have says so, and leads to the list', async () => {
  openAsMember('/uploads/01JF0000000000000000000000')

  expect(await screen.findByRole('heading', { level: 1, name: 'Upload not found' })).toBeInTheDocument()
  expect(screen.getByText(/deleted/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'All uploads' })).toHaveAttribute('href', '/uploads?tab=all')
})

test('a card that was cut off, and rejected readings with their reason, are marked', async () => {
  openAsMember(`/uploads/${BOSTON_LATER.id}`)

  const tin = await card('Tin in Boston')
  expect(tin.getByText('Rejected: no price read')).toBeInTheDocument()
  expect(tin.getByText('Card cut off')).toBeInTheDocument()
  expect(screen.getAllByText('Rejected: good not recognised')).toHaveLength(3)
  expect((await card('Pearls in Boston')).getByText('Disagrees with the price')).toBeInTheDocument()
})

test('readings of an earlier cycle say so, and so does the upload', async () => {
  const backend = createFakeBackend()
  backend.state.observations[0]!.captured_at = '2026-01-01T12:00:00Z'
  openAsMember(`/uploads/${BOSTON.id}`, { backend })

  expect((await card('Diamonds in Boston')).getByText('From an earlier cycle')).toBeInTheDocument()
  expect(within(screen.getByRole('region', { name: 'About this upload' })).getByText('From an earlier cycle')).toBeInTheDocument()
})

test('a stock of zero is sold out, and a missing one unknown', async () => {
  const backend = createFakeBackend()
  const [diamonds, bananas] = backend.state.observations[0]!.readings
  diamonds!.stock = { value: 0, raw: null, confidence: null, engine: null }
  bananas!.stock = null
  openAsMember(`/uploads/${BOSTON.id}`, { backend })

  expect((await card('Diamonds in Boston')).getByRole('row', { name: /^Stock Sold out by colour/ })).toBeInTheDocument()
  expect((await card('Bananas in Boston')).getByRole('row', { name: /^Stock Unknown nothing read/ })).toBeInTheDocument()
})

test('a value that was not read by the OCR says where it is from', async () => {
  const backend = createFakeBackend()
  const [diamonds, bananas] = backend.state.observations[0]!.readings
  const soldOut = { value: 0, raw: null, confidence: null, engine: null }
  Object.assign(diamonds!, { locations: [], screen: null, edited_by: 'uploader', stock: soldOut })
  Object.assign(bananas!, { edited_by: 'admin', stock: soldOut })
  openAsMember(`/uploads/${BOSTON.id}`, { backend })

  expect((await card('Diamonds in Boston')).getByRole('row', { name: /^Stock Sold out set by hand/ })).toBeInTheDocument()
  // The API doesn't tell which field was corrected.
  expect((await card('Bananas in Boston')).getByRole('row', { name: /^Stock Sold out by colour or by hand/ })).toBeInTheDocument()
})

test('a correction says who made it, and keeps what the OCR read', async () => {
  const backend = createFakeBackend()
  const [diamonds, bananas] = backend.state.observations[0]!.readings
  Object.assign(diamonds!, { edited_by: 'uploader', edited_at: new Date().toISOString() })
  diamonds!.price!.value = 1300
  Object.assign(bananas!, { edited_by: 'admin', edited_at: new Date().toISOString() })
  openAsMember(`/uploads/${BOSTON.id}`, { backend })

  const corrected = await card('Diamonds in Boston')
  expect(corrected.getByText('Corrected by uploader')).toBeInTheDocument()
  expect(corrected.getByRole('row', { name: 'Price 1,300 1222 (102%) 96%' })).toBeInTheDocument()
  expect((await card('Bananas in Boston')).getByText('Corrected by admin')).toBeInTheDocument()
})

// ---- Selecting ----

const media = async () => within(await screen.findByRole('region', { name: 'Media' }))
const marked = async () => (await media()).findByRole('img', { name: 'Source with the reading marked' })
const box = async (name: string) => (await media()).findByRole('button', { name: `Select ${name}` })
/** The readings selected in the list and on the media. */
const selected = () => screen.queryAllByRole('button', { current: true }).map((b) => b.textContent || b.getAttribute('aria-label'))

test('selecting a reading boxes it on the image and dims the rest', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${BOSTON.id}`)
  expect(await (await media()).findByRole('img', { name: 'Source' })).toBeInTheDocument()
  expect(selected()).toEqual([])

  await user.click((await card('Pearls in Boston')).getByRole('button', { name: 'Pearls in Boston' }))

  expect(await marked()).toBeInTheDocument()
  expect(selected()).toEqual(['Select Pearls in Boston', 'Pearls in Boston'])
  expect((await media()).getByText('Pearls in Boston · 108% (813) · stock 7,465')).toBeInTheDocument()
  // On a phone the media is above the list.
  expect(scrolledTo).toEqual([screen.getByRole('region', { name: 'Media' })])
  expect(location.search).toBe('?reading=r_05')
})

test('the label of a box has only the values that were read', async () => {
  loadImages()
  const backend = createFakeBackend()
  const [diamonds, bananas] = backend.state.observations[0]!.readings
  Object.assign(diamonds!, { price: null, rejected: true, reason: 'no_price' })
  Object.assign(bananas!, { price_pct: null, stock: null, rejected: true, reason: 'no_price' })
  bananas!.price!.value = 50
  const { user } = openAsMember(`/uploads/${BOSTON.id}`, { backend })

  await user.click(await box('Diamonds in Boston'))
  expect((await media()).getByText('Diamonds in Boston · 102% · stock 598')).toBeInTheDocument()

  await user.click(await box('Bananas in Boston'))
  expect((await media()).getByText('Bananas in Boston · price 50')).toBeInTheDocument()
})

test('tapping a box selects its reading and scrolls to it', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${BOSTON.id}`)

  await user.click(await box('Agate in Boston'))

  expect(selected()).toEqual(['Select Agate in Boston', 'Agate in Boston'])
  expect(await marked()).toBeInTheDocument()
  expect(scrolledTo).toEqual([screen.getByRole('listitem', { name: 'Agate in Boston' })])

  // Also when it is selected already: on a phone the list may be out of sight.
  await user.click(await box('Agate in Boston'))
  expect(scrolledTo).toHaveLength(2)
})

test('boxes can be tapped at full size too', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${BOSTON.id}`)

  await user.click(await (await media()).findByRole('button', { name: 'Open at full size' }))
  const fullSize = within(await screen.findByRole('dialog', { name: 'Source at full size' }))
  await user.click(fullSize.getByRole('button', { name: 'Select Agate in Boston' }))

  expect(fullSize.getByText(/^Agate in Boston · /)).toBeInTheDocument()
  await user.click(fullSize.getByRole('button', { name: 'Close' }))
  expect(selected()).toEqual(['Select Agate in Boston', 'Agate in Boston'])
})

test('?reading= selects a reading and scrolls to it', async () => {
  loadImages()
  openAsMember(`/uploads/${BOSTON.id}?reading=r_05`)

  expect(await marked()).toBeInTheDocument()
  expect(selected()).toEqual(['Select Pearls in Boston', 'Pearls in Boston'])
  expect(scrolledTo).toEqual([screen.getByRole('listitem', { name: 'Pearls in Boston' })])
})

test('a ?reading= the upload does not have is ignored', async () => {
  loadImages()
  openAsMember(`/uploads/${BOSTON.id}?reading=r_99`)

  expect(await (await media()).findByRole('img', { name: 'Source' })).toBeInTheDocument()
  expect(selected()).toEqual([])
})

test('a reading added by hand is marked as added, and has no box', async () => {
  loadImages()
  const backend = createFakeBackend()
  Object.assign(backend.state.observations[0]!.readings[0]!, { locations: [], screen: null, edited_by: 'uploader' })
  const { user } = openAsMember(`/uploads/${BOSTON.id}`, { backend })

  const added = await card('Diamonds in Boston')
  expect(added.getByText('Added by hand')).toBeInTheDocument()
  expect(await box('Bananas in Boston')).toBeInTheDocument()
  expect((await media()).queryByRole('button', { name: 'Select Diamonds in Boston' })).not.toBeInTheDocument()

  await user.click(added.getByRole('button', { name: 'Diamonds in Boston' }))
  expect(selected()).toEqual(['Diamonds in Boston'])
  expect((await media()).getByRole('img', { name: 'Source' })).toBeInTheDocument()
})

// ---- Recordings ----

/** The time of the frame whose picture the media shows; undefined while there is none. */
async function shownFrame() {
  const href = (await media()).queryByRole('img')?.querySelector('image')?.getAttribute('href')
  return href?.match(new RegExp(`/api/v1/observations/${RECORDING.id}/frames/(\\d+)\\?token=`))?.[1]
}
const frames = async () => within((await media()).getByRole('group', { name: 'Frames' }))
const currentFrame = async () => (await frames()).getByRole('button', { current: true }).textContent

const ELSEWHERE = ', values from another frame'
/** How many dashed outlines the picture has, and how many in all. */
const outlines = async (view?: { getByRole: typeof screen.getByRole }) => {
  const picture = view ? view.getByRole('img') : await (await media()).findByRole('img')
  return { dashed: picture.querySelectorAll('rect[data-dashed]').length, all: picture.querySelectorAll('rect').length }
}

test('a recording shows its first frame with readings, and follows the selected reading to its frame', async () => {
  loadImages()
  const { user, requests } = openAsMember(`/uploads/${RECORDING.id}`)
  await waitFor(async () => expect(await shownFrame()).toBe('2733'))
  expect(await currentFrame()).toBe('0:02.7 12 readings')
  expect((await media()).getAllByRole('button', { name: /^Select / })).toHaveLength(12)
  expect(selected()).toEqual(['0:02.7 12 readings'])

  await user.click(screen.getByRole('button', { name: 'Diamonds in Basrah' }))

  await waitFor(async () => expect(await shownFrame()).toBe('11500'))
  expect(await marked()).toBeInTheDocument()
  expect(await currentFrame()).toBe('0:11.5 2 readings')
  expect((await media()).getAllByRole('button', { name: /^Select / }).map((b) => b.getAttribute('aria-label'))).toEqual([
    'Select Diamonds in Basrah',
    'Select Fish in Basrah',
  ])
  // Neither the pictures of the other frames nor the recording itself, which may be large.
  expect(requestedFiles(requests)).toEqual(['frames/2733', 'frames/11500'])
})

test('?reading= opens a recording at the frame of the reading', async () => {
  loadImages()
  const { requests } = openAsMember(`/uploads/${RECORDING.id}?reading=r_033`)

  await waitFor(async () => expect(await shownFrame()).toBe('42000'))
  expect(requestedFiles(requests)).toEqual(['frames/42000'])
  expect(await marked()).toBeInTheDocument()
  expect(await currentFrame()).toBe('0:42.0 11 readings')
  expect(scrolledTo).toEqual([screen.getByRole('listitem', { name: 'Tea Leaves in Basrah' })])
})

const cityGroup = (name: string) => within(screen.getByRole('region', { name }))
/** The names of the cards in a group of the list. */
const cardsIn = (group: string) =>
  cityGroup(group)
    .getAllByRole('button', { name: / in / })
    .map((b) => b.textContent)

test('the readings of a recording are grouped by city, in the order of the recording', async () => {
  const backend = createFakeBackend()
  const { readings } = backend.state.observations[5]!
  // The last reading of Basrah, which is of an earlier frame than most others.
  Object.assign(readings.find((r) => r.id === 'r_034')!, { locations: [], screen: null, edited_by: 'admin' })
  openAsMember(`/uploads/${RECORDING.id}`, { backend })
  await card('Diamonds in Basrah')

  expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
    'Basrah',
    'Calicut',
    'Kolkata',
    'Santo Domingo',
    'Athens',
    'Istanbul',
    'City not recognised',
    'Added by hand',
  ])
  expect(cardsIn('Basrah').slice(0, 4)).toEqual(['Carpets in Basrah', 'Alcohol in Basrah', 'Agate in Basrah', 'Medicine in Basrah'])
  // Readings without a city were between them.
  expect(cardsIn('Basrah').slice(-3)).toEqual(['Unknown good in Basrah', 'Tea Leaves in Basrah', 'Porcelain in Basrah'])
  expect(cardsIn('City not recognised')[0]).toBe('Carpets in an unknown city')
  expect(cardsIn('Added by hand')).toEqual(['Meat in Basrah'])
  expect(cityGroup('Added by hand').queryByRole('button', { name: /^Open the frame/ })).not.toBeInTheDocument()
  // Each reading has one card.
  expect(screen.getAllByRole('button', { name: / in / })).toHaveLength(132)
})

test('the readings of a screenshot are one list without groups', async () => {
  openAsMember(`/uploads/${BOSTON.id}`)

  const diamonds = await screen.findByRole('listitem', { name: 'Diamonds in Boston' })
  expect(within(diamonds.parentElement!).getAllByRole('button', { name: / in Boston$/ })).toHaveLength(12)
  expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Open the frame/ })).not.toBeInTheDocument()
})

test('a reading is shown where its values were read, and not where its good is only visible', async () => {
  loadImages()
  openAsMember(`/uploads/${RECORDING.id}?reading=r_001`)

  await waitFor(async () => expect(await shownFrame()).toBe('30500'))
})

test("the times on a card open the reading's frames, with the reading marked", async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)
  const alcohol = await card('Alcohol in Basrah')
  const times = alcohol.getAllByRole('button', { name: /^Open the frame at / })
  expect(times.map((time) => time.textContent)).toEqual(['0:02.7', '0:30.5'])

  // Not the first one, where selecting the card would lead.
  await user.click(alcohol.getByRole('button', { name: 'Open the frame at 0:30.5' }))

  await waitFor(async () => expect(await shownFrame()).toBe('30500'))
  expect(await marked()).toBeInTheDocument()
  expect(location.search).toBe('?reading=r_002')
  // On a phone the media is above the list.
  expect(scrolledTo).toEqual([screen.getByRole('region', { name: 'Media' })])

  alcohol.getByRole('button', { name: 'Open the frame at 0:02.7' }).focus()
  await user.keyboard('{Enter}')
  await waitFor(async () => expect(await shownFrame()).toBe('2733'))
})

test('choosing a frame only opens it', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)
  await card('Diamonds in Basrah')

  await user.click((await frames()).getByRole('button', { name: '0:11.5 2 readings' }))

  await waitFor(async () => expect(await shownFrame()).toBe('11500'))
  expect(selected()).toEqual(['0:11.5 2 readings'])
  expect(location.search).toBe('')
  expect(scrolledTo).toEqual([])
})

test('choosing a frame keeps the selected reading, which is marked where it can be seen', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}?reading=r_002`)
  await waitFor(async () => expect(await shownFrame()).toBe('2733'))

  await user.click((await frames()).getByRole('button', { name: /^0:16\.5/ }))
  await waitFor(async () => expect(await shownFrame()).toBe('16500'))
  expect(selected()).toEqual(['0:16.5 1 reading', 'Alcohol in Basrah'])
  expect((await media()).getByRole('img', { name: 'Source' })).toBeInTheDocument()

  // Most of these goods were on the first frame too.
  await user.click((await frames()).getByRole('button', { name: '0:30.5 12 readings' }))
  await waitFor(async () => expect(await shownFrame()).toBe('30500'))
  expect((await media()).getAllByRole('button', { name: /^Select / })).toHaveLength(12)
  expect(await marked()).toBeInTheDocument()
  expect(location.search).toBe('?reading=r_002')
  // Only to the reading in the address, when the page opened.
  expect(scrolledTo).toEqual([screen.getByRole('listitem', { name: 'Alcohol in Basrah' })])
})

test('selecting a card leaves the picture where it is when its values were read there', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)
  await card('Alcohol in Basrah')
  await user.click((await frames()).getByRole('button', { name: /^0:30\.5/ }))

  await user.click(screen.getByRole('button', { name: 'Alcohol in Basrah' }))
  expect(await marked()).toBeInTheDocument()
  expect(await shownFrame()).toBe('30500')
  expect(scrolledTo).toEqual([screen.getByRole('region', { name: 'Media' })])

  // The values of Medicine are only on the first one.
  await user.click(screen.getByRole('button', { name: 'Medicine in Basrah' }))
  await waitFor(async () => expect(await shownFrame()).toBe('2733'))

  // Now both are on it.
  await user.click(screen.getByRole('button', { name: 'Alcohol in Basrah' }))
  expect(await shownFrame()).toBe('2733')
})

test('selecting a card whose good is only visible on the picture goes to where its values were read', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)
  await card('Medicine in Basrah')
  await user.click((await frames()).getByRole('button', { name: /^0:30\.5/ }))

  await user.click(screen.getByRole('button', { name: 'Medicine in Basrah' }))

  await waitFor(async () => expect(await shownFrame()).toBe('2733'))
})

test('tapping a box leaves the picture where it is, also where the good is only visible', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)
  await card('Medicine in Basrah')
  await user.click((await frames()).getByRole('button', { name: /^0:30\.5/ }))

  await user.click(await box(`Medicine in Basrah${ELSEWHERE}`))

  expect(await marked()).toBeInTheDocument()
  expect(await shownFrame()).toBe('30500')
  expect(scrolledTo).toEqual([screen.getByRole('listitem', { name: 'Medicine in Basrah' })])
})

test('a good whose values are from another frame has a dashed outline, selected or not', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)

  // Carpets.
  await waitFor(async () => expect(await outlines()).toEqual({ dashed: 1, all: 12 }))
  await user.click(await box('Alcohol in Basrah'))
  expect(await outlines()).toEqual({ dashed: 1, all: 12 })
  await user.click(await box(`Carpets in Basrah${ELSEWHERE}`))
  expect(await outlines()).toEqual({ dashed: 1, all: 12 })

  await user.click((await frames()).getByRole('button', { name: /^0:42\.0/ }))
  await waitFor(async () => expect(await outlines()).toEqual({ dashed: 0, all: 11 }))
})

test('a dashed outline shows the values of its reading, and leads to where they were read', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)

  await user.click(await box('Alcohol in Basrah'))
  expect((await media()).queryByRole('button', { name: /^Read at/ })).not.toBeInTheDocument()

  await user.click(await box(`Carpets in Basrah${ELSEWHERE}`))
  expect((await media()).getByText(/^Carpets in Basrah · .* · stock 582$/)).toBeInTheDocument()
  scrolledTo.length = 0
  await user.click((await media()).getByRole('button', { name: 'Read at 0:30.5' }))

  await waitFor(async () => expect(await shownFrame()).toBe('30500'))
  expect(await marked()).toBeInTheDocument()
  expect((await media()).getByText(/^Carpets in Basrah · /)).toBeInTheDocument()
  expect((await media()).queryByRole('button', { name: /^Read at/ })).not.toBeInTheDocument()
  expect(location.search).toBe('?reading=r_001')
  expect(scrolledTo).toEqual([])
})

test('"Read at" works with the keyboard, which goes on from the outline there', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)
  await user.click(await box(`Carpets in Basrah${ELSEWHERE}`))

  ;(await media()).getByRole('button', { name: 'Read at 0:30.5' }).focus()
  await user.keyboard('{Enter}')

  await waitFor(async () => expect(await box('Carpets in Basrah')).toHaveFocus())
  expect(await shownFrame()).toBe('30500')
})

test('the full size has dashed outlines too, and stays open for "Read at"', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)
  await user.click(await (await media()).findByRole('button', { name: 'Open at full size' }))
  const fullSize = within(await screen.findByRole('dialog', { name: 'Source at full size' }))

  expect(await outlines(fullSize)).toEqual({ dashed: 1, all: 12 })
  await user.click(fullSize.getByRole('button', { name: `Select Carpets in Basrah${ELSEWHERE}` }))
  expect(await outlines(fullSize)).toEqual({ dashed: 1, all: 12 })
  await user.click(fullSize.getByRole('button', { name: 'Read at 0:30.5' }))

  await waitFor(() => expect(fullSize.getByRole('button', { name: 'Select Carpets in Basrah' })).toHaveFocus())
  expect(fullSize.getByRole('button', { name: `Select Medicine in Basrah${ELSEWHERE}` })).toBeInTheDocument()
  expect(fullSize.queryByRole('button', { name: /^Read at/ })).not.toBeInTheDocument()
})

test('the time of a frame without the values of the reading says so, and opens it too', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)
  const times = (await card('Medicine in Basrah')).getAllByRole('button', { name: /^Open the frame at / })
  expect(times.map((time) => time.getAttribute('aria-label'))).toEqual([
    'Open the frame at 0:02.7',
    `Open the frame at 0:30.5${ELSEWHERE}`,
  ])

  await user.click(times[1]!)

  await waitFor(async () => expect(await shownFrame()).toBe('30500'))
  expect(await marked()).toBeInTheDocument()
  expect((await media()).getByRole('button', { name: 'Read at 0:02.7' })).toBeInTheDocument()
})

test('selecting a reading added by hand leaves the picture where it is', async () => {
  loadImages()
  const backend = createFakeBackend()
  Object.assign(backend.state.observations[5]!.readings[0]!, { locations: [], screen: null, edited_by: 'admin' })
  const { user } = openAsMember(`/uploads/${RECORDING.id}`, { backend })
  await card('Diamonds in Basrah')
  await user.click((await frames()).getByRole('button', { name: /^0:30\.5/ }))

  await user.click(cityGroup('Added by hand').getByRole('button', { name: 'Carpets in Basrah' }))

  expect(selected()).toEqual([expect.stringMatching(/^0:30\.5/), 'Carpets in Basrah'])
  expect(await shownFrame()).toBe('30500')
})

test('readings added by hand to a recording have a group of their own, and no frame', async () => {
  const backend = createFakeBackend()
  const reading = backend.state.observations[5]!.readings[0]!
  Object.assign(reading, { locations: [], screen: null, edited_by: 'admin' })
  openAsMember(`/uploads/${RECORDING.id}`, { backend })

  const added = within(await screen.findByRole('region', { name: 'Added by hand' }))
  expect(added.getAllByRole('listitem', { name: 'Carpets in Basrah' })).toHaveLength(1)
  expect((await frames()).getByRole('button', { name: '0:30.5 11 readings' })).toBeInTheDocument()
})

test("tapping a box on a frame's picture selects its reading", async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}?reading=r_013`)

  await user.click(await box('Fish in Basrah'))

  expect(selected()).toEqual(['Select Fish in Basrah', '0:11.5 2 readings', 'Fish in Basrah'])
  expect(await shownFrame()).toBe('11500')
})

test('the picture of a frame opens at full size', async () => {
  loadImages()
  const { user } = openAsMember(`/uploads/${RECORDING.id}`)

  await user.click(await (await media()).findByRole('button', { name: 'Open at full size' }))

  const fullSize = within(await screen.findByRole('dialog', { name: 'Source at full size' }))
  expect(fullSize.getAllByRole('button', { name: /^Select / })).toHaveLength(12)
})

/** A backend whose recording has changed in this way. */
function backendWithRecording(change: Partial<StoredObservation>) {
  const backend = createFakeBackend()
  Object.assign(backend.state.observations[5]!, change)
  return backend
}
const UNREAD: Partial<StoredObservation> = { readings: [], pictureTimes: [], cities: [], language: null, screens: [], processing_ms: null }
const LATER = 'The pictures will be here once the recording was read.'
const NONE = 'There are no pictures of this recording.'

test.each([
  ['is waiting', { ...UNREAD, status: 'queued' }, LATER],
  ['is being read', { ...UNREAD, status: 'processing' }, LATER],
  ['has no readings', { ...UNREAD, status: 'done' }, NONE],
  ['could not be read', { ...UNREAD, status: 'failed', error: 'Cut off.' }, NONE],
] as const)('a recording that %s says why there is no picture', async (_, change, message) => {
  loadImages()
  const { requests } = openAsMember(`/uploads/${RECORDING.id}`, { backend: backendWithRecording(change) })

  expect(await (await media()).findByText(message)).toBeInTheDocument()
  expect((await media()).queryByRole('img')).not.toBeInTheDocument()
  expect(requestedFiles(requests)).toEqual([])
})

test('a recording with only readings added by hand says that there are no pictures, and keeps them', async () => {
  const [reading] = createFakeBackend().state.observations[5]!.readings
  const added = { ...reading!, locations: [], screen: null, edited_by: 'admin' as const }
  storeUploads({ token: 'uwe_x', ids: [RECORDING.id] })
  const backend = backendWithRecording({ ...UNREAD, readings: [added] })
  const { user } = openAsMember(`/uploads/${RECORDING.id}`, { backend })

  expect(await (await media()).findByText(NONE)).toBeInTheDocument()
  await user.click((await card('Carpets in Basrah')).getByRole('button', { name: /^Edit/ }))
  expect((await card('Carpets in Basrah')).getByRole('textbox', { name: 'Price' })).toBeInTheDocument()
})

test('a picture that can not be loaded says so, and the readings can still be corrected', async () => {
  loadImages()
  storeUploads({ token: 'uwe_x', ids: [RECORDING.id] })
  const { user, requests } = openAsMember(`/uploads/${RECORDING.id}`, { backend: backendWithRecording({ pictureTimes: [] }) })

  expect(await (await media()).findByText('The picture is not available.')).toBeInTheDocument()
  // There is no way back to the recording.
  expect(requestedFiles(requests)).toEqual(['frames/2733'])
  await user.click((await card('Diamonds in Basrah')).getByRole('button', { name: /^Edit/ }))
  expect((await card('Diamonds in Basrah')).getByRole('textbox', { name: 'Price' })).toBeInTheDocument()
})

test('a recording whose original is gone still shows its pictures', async () => {
  loadImages()
  openAsMember(`/uploads/${RECORDING.id}`, { backend: backendWithRecording({ media: null }) })

  await waitFor(async () => expect(await shownFrame()).toBe('2733'))
})

test("the picture of this device's recording shows by itself once it was read", async () => {
  startAt('2026-12-01T18:00:00Z')
  loadImages()
  const { readings, pictureTimes } = createFakeBackend().state.observations[5]!
  const backend = backendWithRecording({ ...UNREAD, status: 'processing' })
  storeUploads({ token: 'uwe_x', ids: [RECORDING.id] })
  openAsMember(`/uploads/${RECORDING.id}`, { backend })
  expect(await (await media()).findByText(LATER)).toBeInTheDocument()

  Object.assign(backend.state.observations[5]!, { status: 'done', readings, pictureTimes })
  await passSeconds(3)

  await waitFor(async () => expect(await shownFrame()).toBe('2733'))
  expect((await media()).queryByText(LATER)).not.toBeInTheDocument()
})

test('a recording opened at a reading shows the frame of it, also when it was read only afterwards', async () => {
  startAt('2026-12-01T18:00:00Z')
  loadImages()
  const { readings, pictureTimes } = createFakeBackend().state.observations[5]!
  const backend = backendWithRecording({ ...UNREAD, status: 'processing' })
  storeUploads({ token: 'uwe_x', ids: [RECORDING.id] })
  openAsMember(`/uploads/${RECORDING.id}?reading=r_013`, { backend })
  expect(await (await media()).findByText(LATER)).toBeInTheDocument()

  Object.assign(backend.state.observations[5]!, { status: 'done', readings, pictureTimes })
  await passSeconds(3)

  await waitFor(async () => expect(await shownFrame()).toBe('11500'))
  expect(await marked()).toBeInTheDocument()
})

// ---- Details ----

test('how long the upload took, and which engine read each field, are in a section that starts collapsed', async () => {
  const backend = createFakeBackend()
  const [upload] = backend.state.observations
  upload!.processing_ms = 4210
  upload!.readings[0]!.stock = { value: 0, raw: null, confidence: null, engine: null }
  const { user } = openAsMember(`/uploads/${BOSTON.id}`, { backend })
  await card('Diamonds in Boston')
  const time = screen.getByText('Read in 4.2 s')
  expect(time).not.toBeVisible()

  await user.click(screen.getByText('Details'))

  expect(time).toBeVisible()
  const engines = within(screen.getByRole('table', { name: 'OCR engine of each field' }))
  expect(engines.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Reading', 'City', 'Good', 'Price', 'Percent', 'Stock'])
  expect(engines.getByRole('row', { name: 'Diamonds in Boston tessdata_fast tessdata_fast tessdata_fast tessdata_fast —' })).toBeInTheDocument()
})

// ---- Unusual states ----

/** A backend whose Boston screenshot is not read yet, or could not be. */
function backendWith(change: Partial<ReturnType<typeof createFakeBackend>['state']['observations'][number]>) {
  const backend = createFakeBackend()
  Object.assign(backend.state.observations[0]!, { readings: [], cities: [], language: null, screens: [], processing_ms: null }, change)
  return backend
}

test.each([
  ['queued', 'Waiting', /It is waiting to be read/],
  ['processing', 'Processing', /It is being read now/],
] as const)('an upload that is %s says so next to its picture, and can be checked again', async (status, label, message) => {
  loadImages()
  const backend = backendWith({ status })
  const { user } = openAsMember(`/uploads/${BOSTON.id}`, { backend })

  expect(await screen.findByText(message)).toBeInTheDocument()
  expect(screen.getByText(label)).toBeInTheDocument()
  expect(await (await media()).findByRole('img', { name: 'Source' })).toBeInTheDocument()

  Object.assign(backend.state.observations[0]!, { status: 'done', readings: createFakeBackend().state.observations[0]!.readings })
  await user.click(screen.getByRole('button', { name: 'Check again' }))

  expect(await card('Diamonds in Boston')).toBeTruthy()
  expect(screen.queryByText(message)).not.toBeInTheDocument()
})

test("this device's upload shows its readings by itself once it was read", async () => {
  startAt('2026-12-01T18:00:00Z')
  const backend = backendWith({ status: 'queued' })
  storeUploads({ token: 'uwe_x', ids: [BOSTON.id] })
  openAsMember(`/uploads/${BOSTON.id}`, { backend })
  expect(await screen.findByText(/It is waiting to be read/)).toBeInTheDocument()

  backend.state.observations[0]!.status = 'processing'
  await passSeconds(3)
  expect(await screen.findByText(/It is being read now/)).toBeInTheDocument()

  Object.assign(backend.state.observations[0]!, { status: 'done', readings: createFakeBackend().state.observations[0]!.readings })
  await passSeconds(3)
  expect(await card('Diamonds in Boston')).toBeTruthy()
})

test('a failed upload gives its reason', async () => {
  openAsMember(`/uploads/${BOSTON.id}`, { backend: backendWith({ status: 'failed', error: 'The image is cut off.' }) })

  expect(await screen.findByText('The image is cut off.')).toBeInTheDocument()
  expect(screen.getByText('Failed')).toBeInTheDocument()
})

const NO_READINGS = 'No readings were found in this file.'
const NO_KNOWN_SCREEN = "No market or Products Info screen was recognised. The game's language may not be supported."

test.each<[string, Partial<StoredObservation>]>([
  ['a known screen', { language: 'en', screens: ['unknown', 'purchase'] }],
  // A recording without a still moment.
  ['no screen at all', {}],
])('an upload with %s but without readings says that there are none', async (_, seen) => {
  openAsMember(`/uploads/${BOSTON.id}`, { backend: backendWith({ status: 'done', ...seen }) })

  expect(await screen.findByText(NO_READINGS)).toBeInTheDocument()
  expect(screen.queryByText(NO_KNOWN_SCREEN)).not.toBeInTheDocument()
  expect(screen.queryByText('No known screen')).not.toBeInTheDocument()
})

test('an upload without a known screen says so, and that the language may be the reason', async () => {
  openAsMember(`/uploads/${WITHOUT_KNOWN_SCREEN.id}`)

  expect(await screen.findByText(NO_KNOWN_SCREEN)).toBeInTheDocument()
  expect(screen.queryByText(NO_READINGS)).not.toBeInTheDocument()
  const about = within(screen.getByRole('region', { name: 'About this upload' }))
  expect(about.getByText('No known screen')).toBeInTheDocument()
  expect(about.queryByText('English')).not.toBeInTheDocument()
})

test('an upload whose file is gone says so, and keeps its readings', async () => {
  const backend = createFakeBackend()
  backend.state.observations[0]!.media = null
  openAsMember(`/uploads/${BOSTON.id}`, { backend })

  expect(await (await media()).findByText('The file is no longer available.')).toBeInTheDocument()
  expect(await card('Diamonds in Boston')).toBeTruthy()
})

test('a file that can not be loaded says so', async () => {
  loadImages()
  const backend = createFakeBackend()
  backend.handlers.unshift(http.get('/api/v1/observations/:oid/media', () => new HttpResponse(null, { status: 404 })))
  openAsMember(`/uploads/${BOSTON.id}`, { backend })

  expect(await (await media()).findByText('The file is not available.')).toBeInTheDocument()
})

test('an upload that could not be loaded can be tried again', async () => {
  const backend = createFakeBackend()
  backend.handlers.unshift(http.get('/api/v1/observations/:oid', () => HttpResponse.error(), { once: true }))
  const { user } = openAsMember(`/uploads/${BOSTON.id}`, { backend })

  expect(await screen.findByText('This upload could not be loaded.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Try again' }))

  expect(await card('Diamonds in Boston')).toBeTruthy()
})
