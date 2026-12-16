// The map: how each city is marked, the good selector, the panel of one city, and where screenshots are missing.
import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { expect, onTestFinished, test, vi } from 'vitest'
import { createFakeBackend, type FakeBackend } from './fake/backend'
import { cycleAt } from './fake/clock'
import { SEED } from './fake/seed'
import { coverageOf } from './fake/state'
import { setMarket, type Market } from './test/market'
import { openAsMember } from './test/member'
import { renderApp } from './test/renderApp'

const MARKET: Market = {
  // The two cheapest can't be bought: one is sold out, of the other no stock is known.
  Lisbon: { Medicine: [129, 0, 86], Pearls: [675, null, 90], Cloth: [240, 1200, 96], Tin: [350, 80, 100] },
  Calicut: { Diamonds: [1080, 1457, 90], Pearls: [750, 300, 100] },
  Boston: { Pearls: [810, 40, 108] },
  Basrah: { Carpets: [356, 0, 89] },
}

function withMarket(market: Market = MARKET): FakeBackend {
  const backend = createFakeBackend()
  setMarket(backend, market)
  return backend
}

/** Adds an upload that read another price of the same good in the same city, less surely. */
function dispute(backend: FakeBackend, city: string, item: string) {
  const [upload] = backend.state.observations
  const reading = structuredClone(upload!.readings.find((r) => r.city?.value === city && r.item?.value === item)!)
  reading.price = { ...reading.price!, value: reading.price!.value! + 1, confidence: 0.2 }
  backend.state.observations.push({ ...structuredClone(upload!), id: '01JF0BZZZZZZZZZZZZZZZZZZZZ', readings: [reading] })
}

const markers = async () => within(await screen.findByRole('group', { name: 'Map of the cities' }))
const marker = async (city: string) => (await markers()).getByRole('button', { name: new RegExp(`^${city}:`) })
const panel = () => screen.findByRole('dialog')
const missing = () => within(screen.getByRole('region', { name: 'No data yet' }))

// ---- Markers ----

test('a city is marked by its cheapest good in stock: sold-out goods and those with unknown stock are ignored', async () => {
  openAsMember('/map', { backend: withMarket() })

  expect(await marker('Lisbon')).toHaveAccessibleName('Lisbon: Cloth 96%, in between')
  expect(await marker('Calicut')).toHaveAccessibleName('Calicut: Diamonds 90%, cheap')
  expect(await marker('Boston')).toHaveAccessibleName('Boston: Pearls 108%, dear')
})

test('all 40 cities are on the map; one without prices has a question mark', async () => {
  openAsMember('/map', { backend: withMarket() })

  expect((await markers()).getAllByRole('button')).toHaveLength(40)
  expect(await marker('Edo')).toHaveAccessibleName('Edo: no prices yet')
  expect(await marker('Edo')).toHaveTextContent('?Edo')
})

test('a city with prices but nothing to buy is marked differently from one without prices', async () => {
  openAsMember('/map', { backend: withMarket() })

  expect(await marker('Basrah')).toHaveAccessibleName('Basrah: nothing known to be in stock')
  expect(await marker('Basrah')).toHaveTextContent('–Basrah')
})

test('a city with a disputed price is flagged, whichever good is shown', async () => {
  const backend = withMarket()
  dispute(backend, 'Lisbon', 'Tin')
  const { user } = openAsMember('/map', { backend })

  expect(await marker('Lisbon')).toHaveAccessibleName('Lisbon: Cloth 96%, in between, disputed prices')
  expect(await marker('Calicut')).toHaveAccessibleName('Calicut: Diamonds 90%, cheap')
  await user.click(screen.getByRole('combobox', { name: 'Good' }))
  await user.click(screen.getByRole('option', { name: 'Pearls' }))
  expect(await marker('Lisbon')).toHaveAccessibleName('Lisbon: Pearls 90%, cheap, disputed prices')
})

// ---- Size and zoom ----

/** jsdom has no layout: says how large the map's frame is, in pixels. */
function frameOf(width: number, height: number) {
  const size = { contentRect: { width, height } } as ResizeObserverEntry
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe() {
        this.callback([size], this)
      }
      unobserve() {}
      disconnect() {}
    },
  )
}
const PHONE = [341, 378] as const
const NARROW_PHONE = [326, 378] as const
const DESKTOP = [774, 624] as const

/** What the markers have room for: `full`, `small`, `names` (dots and names) or `dots`. The style sheet shows or hides all names by it. */
const detail = async () => (await screen.findByRole('group', { name: 'Map of the cities' })).dataset.detail

/** The cities whose place is in a frame of this size. */
const inView = async (width: number, height: number) =>
  (await markers())
    .getAllByRole('button')
    .filter(({ style }) => {
      const [x, y] = [parseFloat(style.left), parseFloat(style.top)]
      return x >= 0 && x <= width && y >= 0 && y <= height
    })
    .map((button) => button.getAttribute('aria-label')!.split(':')[0])

test('on a desktop the whole map is in view, with every name and %', async () => {
  frameOf(...DESKTOP)
  openAsMember('/map', { backend: withMarket() })

  expect(await inView(...DESKTOP)).toHaveLength(40)
  expect(await detail()).toBe('full')
  expect(await marker('Lisbon')).toHaveTextContent('96%Lisbon')
})

test.each([PHONE, NARROW_PHONE])('on a phone the map starts with all but the American cities, named, and zooming in adds the prices (%i × %i)', async (...phone) => {
  frameOf(...phone)
  const { user } = openAsMember('/map', { backend: withMarket() })

  const cities = await inView(...phone)
  expect(cities).toHaveLength(32)
  for (const city of ['Boston', 'Nassau', 'Jamaica', 'Santo Domingo', 'Panama City', 'Cayenne', 'Rio de Janeiro', 'Buenos Aires']) {
    expect(cities).not.toContain(city)
  }
  expect(await detail()).toBe('names')
  expect((await marker('Lisbon')).textContent).toBe('Lisbon')

  await user.click(screen.getByRole('button', { name: 'Zoom in' }))

  expect(await detail()).toBe('small')
  expect(await marker('Lisbon')).toHaveTextContent('96%Lisbon')

  await user.click(screen.getByRole('button', { name: 'Zoom in' }))

  expect(await detail()).toBe('full')
})

test('on a smaller map the names and the % are small', async () => {
  frameOf(680, 548)
  openAsMember('/map', { backend: withMarket() })

  await markers()
  expect(await detail()).toBe('small')
  expect(await marker('Lisbon')).toHaveTextContent('96%Lisbon')
})

test('where not all names fit, none is shown', async () => {
  frameOf(300, 250)
  openAsMember('/map', { backend: withMarket() })

  expect(await detail()).toBe('dots')
})

test('the map zooms out no further than to fill its frame, and the view can be reset', async () => {
  frameOf(...PHONE)
  const { user } = openAsMember('/map', { backend: withMarket() })
  const start = await inView(...PHONE)
  const button = (name: string) => screen.getByRole('button', { name })
  expect(button('Zoom out')).toHaveAttribute('aria-disabled', 'true')

  await user.click(button('Zoom in'))
  await user.click(button('Zoom in'))
  expect((await inView(...PHONE)).length).toBeLessThan(start.length)
  await user.click(button('Zoom out'))
  expect(button('Zoom out')).not.toHaveAttribute('aria-disabled', 'true')
  await user.click(button('Reset view'))

  expect(await inView(...PHONE)).toEqual(start)
  expect(button('Zoom out')).toHaveAttribute('aria-disabled', 'true')
})

test('a city outside the view is brought into it when it is opened from the list', async () => {
  frameOf(...PHONE)
  const { user } = openAsMember('/map', { backend: withMarket() })
  expect(await inView(...PHONE)).not.toContain('Nassau')

  await user.click(missing().getByRole('button', { name: 'Nassau' }))

  expect(await inView(...PHONE)).toContain('Nassau')
})

test('a city under the zoom buttons is moved out from there when it is opened', async () => {
  frameOf(...PHONE)
  const { user } = openAsMember('/map', { backend: withMarket() })
  await markers()

  await user.click(missing().getByRole('button', { name: 'Darwin' }))

  // The buttons take about 40 pixels on the right.
  expect(parseFloat((await marker('Darwin')).style.left)).toBeLessThan(PHONE[0] - 40)
})

test('the keyboard stays on a zoom button that has nothing more to do', async () => {
  frameOf(...PHONE)
  const { user } = openAsMember('/map', { backend: withMarket() })
  await markers()
  await user.click(screen.getByRole('button', { name: 'Zoom in' }))
  screen.getByRole('button', { name: 'Zoom out' }).focus()

  await user.keyboard('{Enter}{Enter}')

  expect(await detail()).toBe('names')
  expect(screen.getByRole('button', { name: 'Zoom out' })).toHaveFocus()
})

test('with a larger font in the browser, the names need more room', async () => {
  frameOf(...DESKTOP)
  document.documentElement.style.fontSize = '20px'
  onTestFinished(() => document.documentElement.removeAttribute('style'))
  openAsMember('/map', { backend: withMarket() })

  expect(await detail()).toBe('names')
})

// ---- The good selector ----

test('a chosen good recolours the cities by its %, in stock or not, and cities without a price for it have a question mark', async () => {
  const { user, unmount } = openAsMember('/map', { backend: withMarket() })
  await markers()
  expect(screen.getByRole('combobox', { name: 'Good' })).toHaveTextContent('Cheapest good')

  await user.click(screen.getByRole('combobox', { name: 'Good' }))
  await user.click(screen.getByRole('option', { name: 'Pearls' }))

  const expectPearls = async () => {
    expect(await marker('Lisbon')).toHaveAccessibleName('Lisbon: Pearls 90%, cheap')
    expect(await marker('Calicut')).toHaveAccessibleName('Calicut: Pearls 100%, in between')
    expect(await marker('Boston')).toHaveAccessibleName('Boston: Pearls 108%, dear')
    expect(await marker('Basrah')).toHaveAccessibleName('Basrah: no price for Pearls')
  }
  await expectPearls()
  expect(location.search).toBe('?item=Pearls')
  unmount()

  const { user: later } = renderApp(location.pathname + location.search, { backend: withMarket() })
  await expectPearls()
  await later.click(screen.getByRole('combobox', { name: 'Good' }))
  await later.click(screen.getByRole('option', { name: 'Cheapest good' }))
  expect(await marker('Lisbon')).toHaveAccessibleName('Lisbon: Cloth 96%, in between')
  expect(location.search).toBe('')
})

test('a good in the URL that does not exist is ignored', async () => {
  openAsMember('/map?item=Moonstone', { backend: withMarket() })

  expect(await marker('Lisbon')).toHaveAccessibleName('Lisbon: Cloth 96%, in between')
})

// ---- The city panel ----

test('tapping a city opens its specialty good, its counts and its prices, cheapest first', async () => {
  const backend = withMarket()
  dispute(backend, 'Lisbon', 'Tin')
  const { user } = openAsMember('/map', { backend })

  await user.click(await marker('Lisbon'))

  const city = within(await panel())
  expect(city.getByRole('heading', { name: 'Lisbon' })).toBeInTheDocument()
  expect(city.getByText('Specialty: Medicine')).toBeInTheDocument()
  // Sold out is known to be sold there; an unknown stock isn't.
  expect(city.getByText('4 prices known · 3 sold here')).toBeInTheDocument()
  expect(city.getByText('1 disputed')).toBeInTheDocument()
  expect(city.getByText(/^Last read .* ago$|^Last read just now$/)).toBeInTheDocument()
  const goods = city.getAllByRole('listitem').map((row) => row.textContent)
  expect(goods.map((text) => text?.match(/Medicine|Pearls|Cloth|Tin/)?.[0])).toEqual(['Medicine', 'Pearls', 'Cloth', 'Tin'])
  // Cities sell only some goods, so nothing says that some are missing.
  expect(city.queryByText(/missing/i)).not.toBeInTheDocument()
  expect(city.queryByRole('button', { name: 'Upload a screenshot' })).not.toBeInTheDocument()
})

test('a city whose goods have no known stock still tells when it was read', async () => {
  const { user } = openAsMember('/map', { backend: withMarket({ Lisbon: { Pearls: [675, null, 90] } }) })

  await user.click(await marker('Lisbon'))

  const city = within(await panel())
  expect(city.getByText('1 price known · 0 sold here')).toBeInTheDocument()
  expect(city.getByText(/^Last read/)).toBeInTheDocument()
  expect(city.queryByText(/disputed/)).not.toBeInTheDocument()
})

test('a price in the panel opens its source, and closing that leads back to the city', async () => {
  const { user } = openAsMember('/map', { backend: withMarket() })
  await user.click(await marker('Calicut'))

  await user.click(within(await panel()).getByRole('button', { name: /Diamonds/ }))

  const source = await screen.findByRole('dialog', { name: 'Diamonds in Calicut' })
  expect(await within(source).findByRole('link', { name: /Open upload/ })).toHaveAttribute('href', expect.stringContaining('/uploads/'))
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Diamonds in Calicut' })).not.toBeInTheDocument())
  expect(await screen.findByRole('dialog', { name: 'Calicut' })).toBeInTheDocument()
})

test('"See in market list" opens the prices of the city', async () => {
  const { user } = openAsMember('/map', { backend: withMarket() })
  await user.click(await marker('Calicut'))

  await user.click(within(await panel()).getByRole('link', { name: 'See in market list' }))

  expect(await screen.findByText('2 of 8 prices')).toBeInTheDocument()
  expect(location.pathname + location.search).toBe('/prices?city=Calicut')
})

test('a city without data offers to upload a screenshot instead', async () => {
  const { user } = openAsMember('/map', { backend: withMarket() })
  await user.click(await marker('Edo'))
  const city = within(await panel())
  expect(city.getByText('Specialty: Alcohol')).toBeInTheDocument()
  expect(city.queryByRole('link', { name: 'See in market list' })).not.toBeInTheDocument()
  let picked = false
  screen.getByLabelText('Screenshots and recordings to upload').addEventListener('click', () => (picked = true))

  await user.click(city.getByRole('button', { name: 'Upload a screenshot' }))

  expect(picked).toBe(true)
  expect(location.pathname).toBe('/uploads')
})

test('another city takes the place of the open one, and the panel can be closed', async () => {
  const { user } = openAsMember('/map', { backend: withMarket() })
  await user.click(await marker('Calicut'))
  await user.click(await marker('Boston'))
  expect(await screen.findByRole('dialog', { name: 'Boston' })).toBeInTheDocument()
  expect(await marker('Boston')).toHaveAttribute('aria-expanded', 'true')

  await user.click(within(await panel()).getByRole('button', { name: 'Close' }))

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(await marker('Boston')).toHaveFocus()
})

// ---- No data yet ----

test('the cities without data are listed in the order of the coverage, and open like on the map', async () => {
  const backend = withMarket()
  // Not the order the app would have by itself.
  const zToA = http.get('/api/v1/coverage', () => {
    const { cities, ...coverage } = coverageOf(backend.state, SEED.alliance.id, backend.clock.now())
    return HttpResponse.json({ ...coverage, valid_until: cycleAt(backend.clock.now()).end.toISOString(), cities: cities.toReversed() })
  })
  const { user } = openAsMember('/map', { backend: { ...backend, handlers: [zToA, ...backend.handlers] } })
  await markers()

  const cities = missing().getAllByRole('button').map((b) => b.textContent)
  expect(cities).toHaveLength(36)
  expect(cities.slice(0, 3)).toEqual(['Venice', 'Tunis', 'Stockholm'])
  expect(cities).not.toContain('Lisbon')

  await user.click(missing().getByRole('button', { name: 'Edo' }))
  expect(await screen.findByRole('dialog', { name: 'Edo' })).toBeInTheDocument()
})

// ---- Loading ----

test('when the map data cannot be loaded, it says so and can be tried again', async () => {
  const backend = withMarket()
  const failing = { ...backend, handlers: [http.get('/api/v1/coverage', () => HttpResponse.error(), { once: true }), ...backend.handlers] }
  const { user } = openAsMember('/map', { backend: failing })

  await user.click(await screen.findByRole('button', { name: 'Try again' }))

  expect(await marker('Lisbon')).toBeInTheDocument()
})
