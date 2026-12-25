// The route preview: the button on the route cards, the dialog, and the route on its map.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { City, Item, RouteStop } from './api/types'
import { createFakeBackend, type FakeBackend } from './fake/backend'
import { findMap, frameOf, isInFrame, placeOf } from './test/mapFrame'
import { setMarket, type Market } from './test/market'
import { NORTHERN, openAsMember } from './test/member'
import { server } from './test/server'
import { spoken, withIcons } from './test/spoken'
import { broadcast } from './test/tabs'
import { passSeconds, startAt } from './test/time'

/** Tobacco weighs 50 a unit, Dye 20. */
const THREE_CITIES: Market = {
  Lisbon: { Tobacco: [400, 1000] },
  Boston: { Tobacco: [500, null], Dye: [200, 5000] },
  Edo: { Tobacco: [450, null], Dye: [300, null] },
}

/** Opens the analyzer with the routes of these prices. */
function openMarket(url = '/routes?capacity=1000', market = THREE_CITIES) {
  const backend = createFakeBackend()
  setMarket(backend, market)
  return openAsMember(url, { backend })
}

/** Opens the analyzer with one route with these stops, whatever the prices are. */
function openStops(stops: RouteStop[], url = '/routes?capacity=1000&legs=10') {
  const backend = createFakeBackend()
  const answer = { valid_until: '2099-01-01T00:00:00Z', searched_legs: 10, routes: [{ rank: 1, net_gain: 1, gain_per_capacity: 1, stops, warnings: [] }] }
  backend.handlers.unshift(http.get('/api/v1/routes', () => HttpResponse.json(answer)))
  return openAsMember(url, { backend })
}
/** The same with stops that trade nothing. */
const openRoute = (...cities: City[]) => openStops(cities.map((city) => ({ city, sell: [], buy: [] })))

const card = (name: string) => screen.findByRole('article', { name })
const showOnMap = async (route: string) => within(await card(route)).getByRole('button', { name: 'Show on map' })
const preview = () => screen.findByRole('dialog')
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

const BEST = '1. Lisbon → Boston → Edo'

// ---- The button and the dialog ----

test.each([
  ['Best routes', '/routes?capacity=1000', BEST],
  ['Next move', '/routes?tab=next&from=Lisbon&capacity=1000', '1. Lisbon → Boston'],
])('every route card on "%s" has a "Show on map" button, which opens a dialog named after the route', async (_, url, route) => {
  const { user } = openMarket(url)
  await card(route)
  for (const each of screen.getAllByRole('article')) {
    const button = within(each).getByRole('button', { name: 'Show on map' })
    expect(button).toHaveAttribute('title', 'Show on map')
    expect(button.querySelector('[data-icon="compass"]')).toBeInTheDocument()
  }

  await user.click(await showOnMap(route))

  const dialog = await screen.findByRole('dialog', { name: route })
  expect(within(dialog).getByRole('group', { name: 'Map of the cities' })).toBeInTheDocument()
})

test('the header of the dialog has the rank, the cities, the net gain and a close button, and nothing else', async () => {
  const { user } = openMarket()

  await user.click(await showOnMap(BEST))

  const header = within(await preview()).getByRole('heading', { name: BEST }).closest('header')!
  expect(header).toHaveTextContent(/^1\. Lisbon → Boston → EdoNet gain7,000$/)
  expect(within(header).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Close'])
})

test('the close button, Esc and a click outside close the preview, and the focus returns to the button that opened it', async () => {
  const { user } = openMarket()
  const button = await showOnMap('2. Boston → Edo')

  const ways = [
    async () => user.click(within(await preview()).getByRole('button', { name: 'Close' })),
    async () => user.keyboard('{Escape}'),
    async () => user.click((await preview()).previousElementSibling!),
  ]
  for (const close of ways) {
    await user.click(button)
    expect(await preview()).toHaveAccessibleName('2. Boston → Edo')
    await close()
    await closed()
    expect(button).toHaveFocus()
  }
})

test('the open preview is not in the address, and adds nothing to the history', async () => {
  const { user } = openMarket()
  const button = await showOnMap(BEST)
  const before = [location.href, history.length]

  await user.click(button)
  await preview()

  expect([location.href, history.length]).toEqual(before)
})

test('Back leads to the question before, and closes the preview', async () => {
  const { user } = openMarket()
  await card(BEST)
  await user.click(screen.getByRole('button', { name: 'Fewer sailings' }))
  await user.click(screen.getByRole('button', { name: 'Find routes' }))
  await waitFor(() => expect(location.search).toBe('?capacity=1000&legs=1'))
  await user.click(await showOnMap('1. Boston → Edo'))
  await preview()

  history.back()

  await closed()
  expect(location.search).toBe('?capacity=1000')
  expect(await card(BEST)).toBeInTheDocument()
})

// ---- The cities ----

const DESKTOP = [900, 726] as const
/** The list of the sailings is below the map. */
const PHONE = [388, 380] as const

/** Opens the preview of a route and gives what is on its map. */
async function openPreview(route: string, opened = openMarket()) {
  await opened.user.click(await showOnMap(route))
  return { ...opened, map: within(await findMap()) }
}
const stops = (map: Pick<typeof screen, 'getAllByRole'>) => map.getAllByRole('img')
const names = (elements: HTMLElement[]) => elements.map((element) => element.getAttribute('aria-label'))

test("the route's cities are marked and named, and the start city says that it is the start", async () => {
  const { map } = await openPreview(BEST)

  expect(names(stops(map))).toEqual(['Lisbon, start', 'Boston', 'Edo'])
  expect(stops(map).map((stop) => stop.textContent)).toEqual(['Lisbon', 'Boston', 'Edo'])
  // The style sheet gives it a marker of its own by this.
  expect(stops(map).map((stop) => 'start' in stop.dataset)).toEqual([true, false, false])
})

test('a city the route comes back to is marked once, and the start stays the start', async () => {
  // Each sells what the other one buys.
  const market: Market = { Lisbon: { Tobacco: [400, 1000], Dye: [300, null] }, Boston: { Tobacco: [500, null], Dye: [200, 5000] } }
  const { map } = await openPreview('1. Lisbon → Boston → Lisbon', openMarket('/routes?tab=next&from=Lisbon&capacity=1000&legs=2', market))

  expect(names(stops(map))).toEqual(['Lisbon, start', 'Boston'])
})

test('all other cities are dots without names, and no city has a price or opens anything', async () => {
  const { map, user } = await openPreview(BEST)
  const frame = await findMap()

  expect(frame.querySelectorAll('[data-off-route]')).toHaveLength(37)
  frame.querySelectorAll('[data-off-route]').forEach((dot) => expect(dot).toHaveTextContent(/^$/))
  expect(frame).not.toHaveTextContent('%')
  expect(map.queryByRole('button')).not.toBeInTheDocument()

  await user.click(map.getByText('Boston'))
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
})

test("the route's cities are named at every detail level", async () => {
  // So small that the Map page shows no names.
  frameOf(300, 250)
  const { map, user } = await openPreview(BEST)

  const seen = new Set<string | undefined>()
  for (let clicks = 0; clicks < 4; clicks++) {
    seen.add((await findMap()).dataset.detail)
    for (const city of ['Lisbon', 'Boston', 'Edo']) expect(map.getByText(city)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
  }
  expect([...seen]).toEqual(['dots', 'names', 'small', 'full'])
})

// ---- The arcs ----

/** Opens the preview of a route through these cities. */
const previewOf = (...cities: City[]) => openPreview(`1. ${cities.join(' → ')}`, openRoute(...cities))
/** What is at the middle of each arc: its number, and its cargo where there is room. */
const legs = () => [...document.querySelectorAll<HTMLElement>('[data-leg]')]
const stop = (map: Pick<typeof screen, 'getByRole'>, city: string) => map.getByRole('img', { name: new RegExp(`^${city}(, start)?$`) })

/** How far a place is from the straight line between two others, in pixels: positive to the left of the way from `a` to `b`. */
function leftOf(a: HTMLElement, b: HTMLElement, place: HTMLElement) {
  const [from, to, at] = [placeOf(a), placeOf(b), placeOf(place)]
  const [dx, dy] = [to.x - from.x, to.y - from.y]
  return ((at.x - from.x) * dy - (at.y - from.y) * dx) / Math.hypot(dx, dy)
}

test('each sailing is an arc with an arrowhead and its number, in the order of the route', async () => {
  frameOf(...DESKTOP)
  await previewOf('Lisbon', 'Boston', 'Edo')

  expect(legs().map((leg) => leg.textContent)).toEqual([expect.stringMatching(/^1/), expect.stringMatching(/^2/)])
  const frame = await findMap()
  expect(frame.querySelectorAll('[data-arc]')).toHaveLength(2)
  expect(frame.querySelectorAll('[data-arrowhead]')).toHaveLength(2)
})

test.each([
  // The marker is about 14 pixels wide, and grows with the font.
  ['16px', 7],
  ['24px', 10.5],
])("the arrowhead ends at the destination's marker, at every zoom (font size %s)", async (fontSize, radius) => {
  document.documentElement.style.fontSize = fontSize
  onTestFinished(() => document.documentElement.removeAttribute('style'))
  frameOf(...DESKTOP)
  const { map, user } = await previewOf('Lisbon', 'Istanbul')

  for (let clicks = 0; clicks < 3; clicks++) {
    const head = (await findMap()).querySelector('[data-arrowhead]')!
    const [left, top, width] = head.closest('svg')!.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number]
    const [x, y] = head.getAttribute('points')!.split(/[ ,]/).map(Number) as [number, number]
    const scale = DESKTOP[0] / width
    const to = placeOf(stop(map, 'Istanbul'))
    const gap = Math.hypot((x - left) * scale - to.x, (y - top) * scale - to.y)
    expect(gap).toBeGreaterThan(radius)
    expect(gap).toBeLessThan(radius + 6)
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
  }
})

test('sailings there and back curve to the same side of the direction of travel, so that they are apart', async () => {
  frameOf(...DESKTOP)
  const { map } = await previewOf('Lisbon', 'Istanbul', 'Lisbon')
  const [there, back] = legs() as [HTMLElement, HTMLElement]
  const [lisbon, istanbul] = [stop(map, 'Lisbon'), stop(map, 'Istanbul')]

  expect(leftOf(lisbon, istanbul, there)).toBeGreaterThan(20)
  expect(leftOf(istanbul, lisbon, back)).toBeGreaterThan(20)
})

test('the same sailing made again has an arc of its own', async () => {
  frameOf(...DESKTOP)
  const { map } = await previewOf('Lisbon', 'Istanbul', 'Lisbon', 'Istanbul')
  const [first, , again] = legs() as [HTMLElement, HTMLElement, HTMLElement]
  const [lisbon, istanbul] = [stop(map, 'Lisbon'), stop(map, 'Istanbul')]

  expect(leftOf(lisbon, istanbul, again)).toBeGreaterThan(leftOf(lisbon, istanbul, first) + 20)
})

test('an arc along the edge of the map stays on it, with its number', async () => {
  frameOf(...DESKTOP)
  await previewOf('Cape Town', 'Buenos Aires', 'Cape Town')

  for (const leg of legs()) expect(isInFrame(leg, ...DESKTOP)).toBe(true)
  const [there, back] = legs().map(placeOf)
  expect(Math.abs(there!.y - back!.y)).toBeGreaterThan(20)
})

// ---- The view ----

/** The part of the map that is in view, in map units. */
async function seen() {
  const [left, top, width, height] = (await findMap()).querySelector('svg')!.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number]
  return { left, top, right: left + width, bottom: top + height, width }
}
const zoomOut = () => screen.getByRole('button', { name: 'Zoom out' })
const inView = (map: Pick<typeof screen, 'getAllByRole'>, [width, height]: readonly [number, number]) =>
  stops(map).filter((stop) => isInFrame(stop, width, height)).map((stop) => stop.textContent)

test.each([
  ['desktop', DESKTOP],
  ['phone', PHONE],
] as const)('a regional route opens zoomed in, with room for the names around its stops (%s)', async (_, frame) => {
  frameOf(frame[0], frame[1])
  const { map } = await previewOf('Lisbon', 'Seville', 'Nantes')

  expect(zoomOut()).not.toHaveAttribute('aria-disabled', 'true')
  for (const each of stops(map)) {
    const { x, y } = placeOf(each)
    expect(Math.min(x, frame[0] - x)).toBeGreaterThanOrEqual(80)
    expect(Math.min(y, frame[1] - y)).toBeGreaterThanOrEqual(40)
  }
  // No larger than that needs: in one direction, some stop is about as near to the edge as it may be.
  const nearest = (side: 'x' | 'y', room: number) => Math.min(...stops(map).map(placeOf).map((at) => Math.min(at[side], room - at[side])))
  expect(nearest('x', frame[0]) < 115 || nearest('y', frame[1]) < 65).toBe(true)
})

test('a route across the whole map opens with every stop in view, and nothing beyond the map', async () => {
  frameOf(...DESKTOP)
  const { map } = await previewOf('Buenos Aires', 'Stockholm', 'Edo', 'Cape Town')

  expect(inView(map, DESKTOP)).toEqual(['Buenos Aires', 'Stockholm', 'Edo', 'Cape Town'])
  const { left, top, right, bottom } = await seen()
  expect(Math.min(left, top)).toBeGreaterThan(-1)
  expect(right).toBeLessThan(1799)
  expect(bottom).toBeLessThan(1451)
})

test('stops in a corner of the map still open zoomed in: beyond the edge no room is needed', async () => {
  frameOf(...DESKTOP)
  const { map } = await previewOf('Nassau', 'Jamaica')

  expect(inView(map, DESKTOP)).toEqual(['Nassau', 'Jamaica'])
  const { left, width } = await seen()
  expect(left).toBeCloseTo(0)
  expect(width).toBeLessThan(700)
})

test('where not every stop fits, the start and as many of the first sailings as fit are in view', async () => {
  frameOf(...PHONE)
  // Without Buenos Aires, Boston would fit.
  const { map } = await previewOf('Edo', 'Lisbon', 'Buenos Aires', 'Boston')

  expect(inView(map, PHONE)).toEqual(['Edo', 'Lisbon'])
})

test('where the margin gets small, a stop is still kept from under the zoom buttons', async () => {
  // Darwin would be under them if the route were in the middle.
  frameOf(...PHONE)
  const { map } = await previewOf('Copenhagen', 'Darwin')
  expect(inView(map, PHONE)).toEqual(['Copenhagen', 'Darwin'])
  // The buttons take about 40 pixels on the right.
  expect(placeOf(stop(map, 'Darwin')).x).toBeLessThan(PHONE[0] - 40)
})

test('where the margin gets small, the numbers of the arcs still have room', async () => {
  // The arc to Athens is the furthest to the right.
  frameOf(...PHONE)
  const { map } = await previewOf('Stockholm', 'Athens', 'Boston')
  expect(inView(map, PHONE)).toEqual(['Stockholm', 'Athens', 'Boston'])
  expect(placeOf(legs()[0]!).x).toBeLessThan(PHONE[0] - 10)
})

test('where not even the first sailing fits, the start is in view', async () => {
  frameOf(...PHONE)
  const { map } = await previewOf('Buenos Aires', 'Edo', 'Manila')

  expect(inView(map, PHONE)).toEqual(['Buenos Aires'])
})

test('after panning and zooming, "Reset view" returns to the fitted view', async () => {
  frameOf(...DESKTOP)
  const { map, user } = await previewOf('Lisbon', 'Seville', 'Nantes')
  const fitted = await seen()
  const places = () => [...stops(map), ...legs()].map(placeOf)
  const before = places()
  const frame = await findMap()
  // jsdom has no pointer capture.
  frame.setPointerCapture = () => {}

  fireEvent.pointerDown(frame, { pointerId: 1, button: 0, buttons: 1, clientX: 300, clientY: 300 })
  fireEvent.pointerMove(frame, { pointerId: 1, buttons: 1, clientX: 340, clientY: 320 })
  fireEvent.pointerUp(frame, { pointerId: 1 })

  // The arcs' numbers and the cities move alike, and so does the drawing.
  places().forEach(({ x, y }, i) => {
    expect(x - before[i]!.x).toBeCloseTo(40)
    expect(y - before[i]!.y).toBeCloseTo(20)
  })
  const panned = await seen()
  expect(((fitted.left - panned.left) * DESKTOP[0]) / panned.width).toBeCloseTo(40)

  await user.click(zoomOut())
  expect((await seen()).width).toBeGreaterThan(fitted.width)
  await user.click(screen.getByRole('button', { name: 'Reset view' }))

  expect(await seen()).toEqual(fitted)
  expect(places()).toEqual(before)
})

// ---- The labels ----

/** What is at the middle of each arc, with its icons. */
const onArcs = () => legs().map(withIcons)
const list = async () => within(await preview()).getByRole('list', { name: 'Sailings' })
const listed = async () => [...(await list()).children] as HTMLElement[]

/** What a screen reader says for each sailing in the list: which one it is, and its lists of goods. */
const heard = async () =>
  (await listed()).map((sailing) => [
    spoken(sailing.firstElementChild!),
    ...within(sailing)
      .queryAllByRole('list')
      .map((goods) => `${goods.getAttribute('aria-label')}: ${[...goods.children].map(spoken).join(', ')}`),
  ])

/** Per weight, Tobacco gains more than Dye in Boston. */
const TWO_GOODS: Market = {
  Lisbon: { Dye: [200, 5000], Tobacco: [400, 10] },
  Boston: { Dye: [300, null], Tobacco: [900, null], Alcohol: [850, 1] },
  Edo: { Alcohol: [1000, null] },
}

test('on "Best routes", the label of a sailing lists the goods to buy for it in the order of the server, with quantity and price', async () => {
  frameOf(...DESKTOP)
  await openPreview(BEST, openMarket('/routes?capacity=1000', TWO_GOODS))

  expect(onArcs()).toEqual([
    '1Tobacco [crate]10 units at [coin]400 eachDye [crate]25 units at [coin]200 each',
    '2Alcohol [crate]1 unit at [coin]850 each',
  ])
})

test('in a desktop-sized frame, the labels are on the arcs, and the list of them is hidden', async () => {
  frameOf(...DESKTOP)
  await openPreview(BEST, openMarket('/routes?capacity=1000', TWO_GOODS))

  expect(onArcs()[0]).toContain('Tobacco')
  expect(await list()).toHaveAttribute('data-hidden')
})

test('in a phone-sized frame, the arcs have only their numbers, and the labels are in a list; zooming in brings them onto the arcs, and zooming out back', async () => {
  frameOf(...PHONE)
  const { user } = await openPreview(BEST, openMarket('/routes?capacity=1000', TWO_GOODS))
  const inList = async () => {
    expect(onArcs()).toEqual(['1', '2'])
    expect(await list()).not.toHaveAttribute('data-hidden')
    expect((await listed()).map((leg) => leg.textContent)).toEqual([expect.stringMatching(/1Tobacco.*Dye/), expect.stringMatching(/2Alcohol/)])
  }
  await inList()

  await user.click(screen.getByRole('button', { name: 'Zoom in' }))
  expect(onArcs()).toEqual([expect.stringMatching(/^1Tobacco.*Dye/), expect.stringMatching(/^2Alcohol/)])
  expect(await list()).toHaveAttribute('data-hidden')

  await user.click(zoomOut())
  await inList()
})

test.each([
  ['on the arcs', DESKTOP],
  ['in the list', PHONE],
] as const)('screen readers hear each sailing once and in order, also with the labels %s', async (_, frame) => {
  frameOf(frame[0], frame[1])
  await openPreview(BEST, openMarket('/routes?capacity=1000', TWO_GOODS))

  expect(await heard()).toEqual([
    ['Sailing 1: Lisbon to Boston', 'To buy: Tobacco 10 units at 400 each, Dye 25 units at 200 each'],
    ['Sailing 2: Boston to Edo', 'To buy: Alcohol 1 unit at 850 each'],
  ])
  expect(spoken(await findMap())).not.toMatch(/Tobacco|Dye|Alcohol|[12]/)
})

const trade = (item: Item, quantity: number, price: number) => ({ item, quantity, price, amount: quantity * price })

test('the goods to buy stay in the order received, whatever it is', async () => {
  frameOf(...DESKTOP)
  const buy = [trade('Tin', 3, 350), trade('Agate', 1, 1000), trade('Fish', 7, 70)]
  await openPreview('1. Lisbon → Boston', openStops([{ city: 'Lisbon', sell: [], buy }, { city: 'Boston', sell: [], buy: [] }]))

  expect(await heard()).toEqual([['Sailing 1: Lisbon to Boston', 'To buy: Tin 3 units at 350 each, Agate 1 unit at 1,000 each, Fish 7 units at 70 each']])
  expect(onArcs()[0]).toMatch(/Tin.*Agate.*Fish/)
})

test('on "Next move", goods already on board come after the goods to buy, without a price', async () => {
  frameOf(...DESKTOP)
  // No city has a price for Medicine. 4 of it weigh 44.
  const url = '/routes?tab=next&from=Lisbon&capacity=1044&legs=2&items=Medicine:4'
  await openPreview(BEST, openMarket(url, TWO_GOODS))

  expect(onArcs()).toEqual([
    '1Tobacco [crate]10 units at [coin]400 eachDye [crate]25 units at [coin]200 eachMedicine [crate]4 units',
    '2Alcohol [crate]1 unit at [coin]850 eachMedicine [crate]4 units',
  ])
  expect(await heard()).toEqual([
    ['Sailing 1: Lisbon to Boston', 'To buy: Tobacco 10 units at 400 each, Dye 25 units at 200 each', 'Already on board: Medicine 4 units'],
    ['Sailing 2: Boston to Edo', 'To buy: Alcohol 1 unit at 850 each', 'Already on board: Medicine 4 units'],
  ])
})

/** What is listed as already on board on each sailing. */
const onBoard = async () => (await heard()).map((lists) => lists.find((goods) => goods.startsWith('Already on board'))?.replace(/^.*: /, ''))

test('a good on board is listed with what is left of it, until the stop that sells the last of it', async () => {
  const stops: RouteStop[] = [
    { city: 'Lisbon', sell: [trade('Tin', 2, 350)], buy: [] },
    { city: 'Boston', sell: [trade('Tin', 3, 350)], buy: [] },
    { city: 'Edo', sell: [trade('Dye', 6, 300)], buy: [] },
    { city: 'Manila', sell: [], buy: [] },
  ]
  await openPreview('1. Lisbon → Boston → Edo → Manila', openStops(stops, '/routes?tab=next&from=Lisbon&capacity=1000&legs=3&items=Tin:9&items=Dye:6'))

  expect(await onBoard()).toEqual(['Tin 7 units, Dye 6 units', 'Tin 4 units, Dye 6 units', 'Tin 4 units'])
})

test('selling what was bought for a sailing leaves the same good that was on board before', async () => {
  // The server adds up what a stop sells of a good, wherever it is from.
  const stops: RouteStop[] = [
    { city: 'Lisbon', sell: [], buy: [trade('Tobacco', 10, 400)] },
    { city: 'Boston', sell: [trade('Tobacco', 10, 450)], buy: [trade('Tobacco', 4, 450)] },
    { city: 'Edo', sell: [trade('Tobacco', 9, 500)], buy: [trade('Dye', 1, 200)] },
    { city: 'Manila', sell: [trade('Dye', 1, 300)], buy: [] },
  ]
  await openPreview('1. Lisbon → Boston → Edo → Manila', openStops(stops, '/routes?tab=next&from=Lisbon&capacity=1000&legs=3&items=Tobacco:5'))

  expect(await onBoard()).toEqual(['Tobacco 5 units', 'Tobacco 5 units', undefined])
})

/** Nothing is known to be for sale in Lisbon. */
const NOTHING_IN_LISBON: Market = { Boston: { Dye: [200, 5000] }, Edo: { Dye: [300, null] } }
const dashed = async () => [...(await findMap()).querySelectorAll('[data-arc]')].map((arc) => arc.hasAttribute('data-empty'))

test('a sailing with an empty hold is a dashed arc and says "Sailing empty"', async () => {
  frameOf(...DESKTOP)
  await openPreview(BEST, openMarket('/routes?tab=next&from=Lisbon&capacity=1000&legs=2', NOTHING_IN_LISBON))

  expect(onArcs()).toEqual(['1Sailing empty', expect.stringContaining('Dye')])
  expect((await listed()).map(spoken)[0]).toBe('Sailing 1: Lisbon to Boston Sailing empty')
  expect(await dashed()).toEqual([true, false])
})

test('a sailing with only goods on board is not empty', async () => {
  frameOf(...DESKTOP)
  await openPreview(BEST, openMarket('/routes?tab=next&from=Lisbon&capacity=1000&legs=2&items=Medicine:4', NOTHING_IN_LISBON))

  expect(onArcs()).toEqual(['1Medicine [crate]4 units', expect.stringMatching(/Dye.*Medicine/)])
  expect(await dashed()).toEqual([false, false])
})

// ---- Reloads ----

/** Changes the prices, as another member's upload does, and has the routes load again. */
function uploadMarket(backend: FakeBackend, market: Market) {
  setMarket(backend, market)
  broadcast({ type: 'upload-finished', allianceId: NORTHERN.allianceId })
}

test('after a reload the preview shows its route with the new rank, gain, quantities and order', async () => {
  frameOf(...DESKTOP)
  const { backend } = await openPreview(BEST, openMarket('/routes?capacity=1000', TWO_GOODS))
  expect(onArcs()[0]).toMatch(/Tobacco.*10 units.*Dye.*25 units/)

  // Now Dye gains more per weight than Tobacco, and another route gains more than this one.
  uploadMarket(backend, {
    Lisbon: { Dye: [200, 20], Tobacco: [400, 5000] },
    Boston: { Dye: [300, null], Tobacco: [500, null], Alcohol: [850, 1] },
    Edo: { Alcohol: [1000, null] },
    Manila: { Agate: [1000, 5000] },
    Jamaica: { Agate: [9000, null] },
  })

  const dialog = await screen.findByRole('dialog', { name: '2. Lisbon → Boston → Edo' })
  // 20 × 100 + 12 × 100 + 1 × 150
  expect(dialog).toHaveTextContent('Net gain3,350')
  expect(onArcs()).toEqual([
    '1Dye [crate]20 units at [coin]200 eachTobacco [crate]12 units at [coin]400 each',
    '2Alcohol [crate]1 unit at [coin]850 each',
  ])
  expect((await heard())[0]).toEqual(['Sailing 1: Lisbon to Boston', 'To buy: Dye 20 units at 200 each, Tobacco 12 units at 400 each'])
})

test('when its route is no longer listed after a reload, the preview closes for good, and the focus goes to the route list', async () => {
  const { backend } = await openPreview(BEST)

  uploadMarket(backend, { Manila: { Agate: [1000, 5000] }, Jamaica: { Agate: [9000, null] } })

  await closed()
  await waitFor(() => expect(screen.getByRole('list', { name: 'Routes' })).toHaveFocus())

  // The route is back, but the member didn't ask for it again.
  uploadMarket(backend, THREE_CITIES)
  await card(BEST)
  await closed()
})

test('at the price reset the preview closes, and the focus goes to what is there instead of the route list', async () => {
  startAt('2026-12-01T13:50:00Z')
  onTestFinished(() => void vi.useRealTimers())
  await openPreview(BEST)

  await passSeconds(11 * 60)

  await closed()
  await waitFor(() => expect(document.activeElement).toHaveTextContent(/^There are no prices yet this cycle\./))
})

test('when the routes cannot be loaded after the price reset, the preview closes, and the focus goes to the message', async () => {
  startAt('2026-12-01T13:50:00Z')
  onTestFinished(() => void vi.useRealTimers())
  await openPreview(BEST)
  server.use(http.get('/api/v1/routes', () => HttpResponse.error()))

  await passSeconds(11 * 60)

  await closed()
  await waitFor(() => expect(document.activeElement).toHaveTextContent(/^The routes could not be loaded\./))
})
