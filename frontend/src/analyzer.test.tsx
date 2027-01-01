// The analyzer: both forms and the request they send, the number of sailings, the calculation mode, their inputs in the URL, switching tabs, nothing kept on the device, and the routes.
import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, test, vi } from 'vitest'
import { createFakeBackend } from './fake/backend'
import { SEED_MEDIA } from './fake/seed'
import { setMarket, type Market } from './test/market'
import type { UserEvent } from '@testing-library/user-event'
import { NORTHERN, openAsMember } from './test/member'
import { server } from './test/server'
import { spoken, withIcons } from './test/spoken'
import { storeAlliances } from './test/storedAlliances'
import { renderApp } from './test/renderApp'
import { passSeconds, startAt } from './test/time'

afterEach(() => {
  vi.useRealTimers()
})

/** What the app asked of GET /routes, one entry per request. */
const routeQueries = (requests: Request[]) =>
  requests.filter((r) => new URL(r.url).pathname === '/api/v1/routes').map((r) => [...new URL(r.url).searchParams].map(([k, v]) => `${k}=${v}`).sort())

const cards = () => within(screen.getByRole('list', { name: 'Routes' })).getAllByRole('article')
const loaded = () => screen.findByRole('list', { name: 'Routes' })

const capacity = () => screen.getByRole('textbox', { name: 'Capacity' })
const find = () => screen.getByRole('button', { name: 'Find routes' })
const sailings = () => screen.getByRole('spinbutton', { name: 'Sailings, at most' })
const fewer = () => screen.getByRole('button', { name: 'Fewer sailings' })
const more = () => screen.getByRole('button', { name: 'More sailings' })
async function setSailings(user: UserEvent, value: string) {
  await user.clear(sailings())
  await user.type(sailings(), value)
}
const calculationMode = () => screen.getByRole('radiogroup', { name: 'Calculation mode' })
const modeOption = (name: string) => within(calculationMode()).getByRole('radio', { name })
const NO_STOCK_LIMIT = 'Stock is not checked: the cities may not have this much for sale.'

test('the main navigation leads to "Routes", which is also the title of the page', async () => {
  const { user } = openAsMember('/prices')
  await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Routes' }))
  expect(screen.getByRole('heading', { level: 1, name: 'Routes' })).toBeInTheDocument()
  expect(window.location.pathname).toBe('/routes')
})

// ---- Best routes ----

test('"Best routes" asks for routes from anywhere, with two legs and the current stock unless told otherwise', async () => {
  const { user, requests } = openAsMember('/routes')
  expect(screen.getByRole('tab', { name: 'Best routes' })).toHaveAttribute('aria-selected', 'true')

  await user.type(capacity(), '12000')
  expect(routeQueries(requests)).toEqual([])
  await user.click(find())
  await loaded()
  expect(routeQueries(requests)).toEqual([['capacity=12000', 'legs=2', 'limit=10', 'stock=current']])
  expect(cards()).toHaveLength(10)

  await setSailings(user, '4')
  await user.click(modeOption('No stock limit'))
  await user.click(find())
  await waitFor(() => expect(routeQueries(requests)).toHaveLength(2))
  expect(routeQueries(requests)[1]).toEqual(['capacity=12000', 'legs=4', 'limit=10', 'stock=ignore'])
  expect(screen.queryByText('More options')).not.toBeInTheDocument()
})

test('the calculation mode is "Current stock" unless told otherwise, and one line under it says what the selected one does', async () => {
  const { user } = openAsMember('/routes')
  expect(modeOption('Current stock')).toBeChecked()
  expect(calculationMode()).toHaveAccessibleDescription('At most the stock last seen, less what this route already bought there.')
  expect(screen.queryByText(NO_STOCK_LIMIT)).not.toBeInTheDocument()

  await user.click(modeOption('Restocked'))
  expect(calculationMode()).toHaveAccessibleDescription(
    'Up to the highest stock seen this cycle, as if you used a restock ticket at every visit.',
  )
  expect(screen.queryByText(NO_STOCK_LIMIT)).not.toBeInTheDocument()

  await user.click(modeOption('No stock limit'))
  expect(calculationMode()).toHaveAccessibleDescription(NO_STOCK_LIMIT)
  expect(screen.getByText(NO_STOCK_LIMIT)).toBeVisible()
})

test('without a capacity nothing is asked, and the form says what is missing', async () => {
  const { user, requests } = openAsMember('/routes')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()

  await user.click(find())

  expect(capacity()).toBeInvalid()
  expect(capacity()).toHaveAccessibleDescription("Enter your ship's capacity.")
  expect(routeQueries(requests)).toEqual([])
})

// ---- Sailings ----

test('"Sailings, at most" steps by one between 1 and 10 with − and +, which stop at the limits', async () => {
  const { user, requests } = openAsMember('/routes')
  await user.type(capacity(), '900')
  expect(sailings()).toHaveValue('2')
  expect(sailings()).toHaveAttribute('inputmode', 'numeric')

  await user.click(fewer())
  expect(sailings()).toHaveValue('1')
  expect(fewer()).toBeDisabled()
  expect(sailings()).toHaveFocus()
  expect(more()).toBeEnabled()
  await user.click(find())
  await loaded()
  expect(routeQueries(requests).at(-1)).toContain('legs=1')

  for (let i = 0; i < 9; i++) await user.click(more())
  expect(sailings()).toHaveValue('10')
  expect(more()).toBeDisabled()
  expect(fewer()).toBeEnabled()
  // The disabled button can't keep the focus: the number takes it.
  expect(sailings()).toHaveFocus()
  await user.click(find())
  await waitFor(() => expect(routeQueries(requests)).toHaveLength(2))
  expect(routeQueries(requests)[1]).toContain('legs=10')
  expect(query()).toEqual(['capacity=900', 'legs=10'])
})

test('"Sailings, at most" takes any digits while typing, and brings them into 1–10 on leaving it, without an error', async () => {
  const { user } = openAsMember('/routes')
  await user.clear(sailings())
  await user.type(sailings(), '1x5')
  expect(sailings()).toHaveValue('15')
  expect(more()).toBeDisabled()
  await user.tab()
  expect(sailings()).toHaveValue('10')

  await setSailings(user, '0')
  expect(fewer()).toBeDisabled()
  await user.tab()
  expect(sailings()).toHaveValue('1')
  expect(sailings()).toBeValid()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('an empty "Sailings, at most" goes back to the tab\'s default on leaving it', async () => {
  const { user } = openAsMember('/routes')
  await setSailings(user, '7')
  await user.clear(sailings())
  await user.tab()
  expect(sailings()).toHaveValue('2')

  await openNextMove(user)
  await setSailings(user, '7')
  await user.clear(sailings())
  await user.tab()
  expect(sailings()).toHaveValue('1')
})

test('"Sailings, at most" is brought into 1–10 on asking for routes, and an empty one asks with the default', async () => {
  const { user, requests } = openAsMember('/routes')
  await setSailings(user, '25{Enter}')
  expect(sailings()).toHaveValue('10')
  expect(routeQueries(requests)).toEqual([])

  await user.type(capacity(), '900')
  await setSailings(user, '0{Enter}')
  await loaded()
  expect(routeQueries(requests)).toEqual([['capacity=900', 'legs=1', 'limit=10', 'stock=current']])
  expect(sailings()).toHaveValue('1')

  await user.clear(sailings())
  await user.type(sailings(), '{Enter}')
  await waitFor(() => expect(routeQueries(requests)).toHaveLength(2))
  expect(routeQueries(requests)[1]).toEqual(['capacity=900', 'legs=2', 'limit=10', 'stock=current'])
  expect(sailings()).toHaveValue('2')
})

test('the arrow keys step "Sailings, at most" within 1–10', async () => {
  const { user } = openAsMember('/routes')
  await user.click(sailings())
  await user.keyboard('{ArrowUp}')
  expect(sailings()).toHaveValue('3')
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
  expect(sailings()).toHaveValue('1')
  await setSailings(user, '9')
  await user.keyboard('{ArrowUp}{ArrowUp}')
  expect(sailings()).toHaveValue('10')
})

// ---- Next move ----

const openNextMove = (user: UserEvent) => user.click(screen.getByRole('tab', { name: 'Next move' }))
const startCity = () => screen.getByRole('combobox', { name: 'Start city' })
const goods = () => screen.queryAllByRole('group', { name: /^Good \d$/ })
const goodOf = (row: HTMLElement) => within(row).getByRole('combobox', { name: 'Good' })
const quantityOf = (row: HTMLElement) => within(row).getByRole('textbox', { name: 'Quantity' })
const goodsOnBoard = () => goods().map((row) => [(goodOf(row) as HTMLSelectElement).value, (quantityOf(row) as HTMLInputElement).value])

async function addGood(user: UserEvent, good: string, quantity: string) {
  await user.click(screen.getByRole('button', { name: 'Add a good' }))
  const row = goods().at(-1)!
  await user.selectOptions(goodOf(row), good)
  await user.type(quantityOf(row), quantity)
}

test('"Next move" asks for routes from a city with the goods on board, with one leg unless told otherwise', async () => {
  const { user, requests } = openAsMember('/routes')
  await openNextMove(user)
  await user.selectOptions(startCity(), 'Calicut')
  await user.type(capacity(), '12000')
  await addGood(user, 'Tobacco', '120')
  await addGood(user, 'Tea Leaves', '40')
  await user.click(find())
  await loaded()

  expect(routeQueries(requests)).toEqual([
    ['capacity=12000', 'from=Calicut', 'items=Tea Leaves:40', 'items=Tobacco:120', 'legs=1', 'limit=10', 'stock=current'],
  ])
  for (const card of cards()) expect(within(card).getAllByRole('heading', { level: 3 })[0]).toHaveTextContent('Calicut')
})

test('"Next move" asks for routes in the calculation mode picked, and keeps it in the address', async () => {
  const { user, requests } = openAsMember('/routes?tab=next')
  await user.selectOptions(startCity(), 'Calicut')
  await user.type(capacity(), '900')
  await user.click(modeOption('Restocked'))
  await user.click(find())
  await loaded()

  expect(routeQueries(requests)).toEqual([['capacity=900', 'from=Calicut', 'legs=1', 'limit=10', 'stock=restock']])
  expect(query()).toEqual(['tab=next', 'from=Calicut', 'capacity=900', 'stock=restock'])
})

test('"Next move" says what is missing on each input, and ignores an empty row', async () => {
  const { user, requests } = openAsMember('/routes?tab=next')
  await addGood(user, 'Tobacco', '0')
  await user.click(screen.getByRole('button', { name: 'Add a good' }))
  await user.type(quantityOf(goods()[1]!), '5')
  await user.click(screen.getByRole('button', { name: 'Add a good' }))
  await user.click(find())

  expect(startCity()).toHaveAccessibleDescription('Choose the city you are in.')
  expect(capacity()).toHaveAccessibleDescription("Enter your ship's capacity.")
  expect(quantityOf(goods()[0]!)).toHaveAccessibleDescription('Enter how many you have.')
  expect(goodOf(goods()[1]!)).toHaveAccessibleDescription('Choose a good.')
  expect(goodOf(goods()[2]!)).toBeValid()
  expect(quantityOf(goods()[2]!)).toBeValid()
  expect(routeQueries(requests)).toEqual([])
})

test('the weight of the goods on board is added up while typing; more than the ship carries is flagged and not sent', async () => {
  const { user, requests } = openAsMember('/routes?tab=next')
  await user.selectOptions(startCity(), 'Calicut')
  await user.type(capacity(), '1000')
  await addGood(user, 'Dye', '40')
  expect(screen.getByText('Weight: 800 of 1,000')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()

  await addGood(user, 'Tobacco', '5')
  expect(screen.getByText('Weight: 1,050 of 1,000')).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('50 more than your ship carries.')
  expect(find()).toBeDisabled()
  await user.type(capacity(), '{Enter}')
  expect(routeQueries(requests)).toEqual([])

  await user.click(screen.getByRole('button', { name: 'Remove Tobacco' }))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await user.click(find())
  await waitFor(() => expect(routeQueries(requests)).toHaveLength(1))
})

test('at most 8 different goods can be on board, and each is offered once', async () => {
  const { user } = openAsMember('/routes?tab=next')
  const names = ['Agate', 'Alcohol', 'Bananas', 'Carpets', 'Cloth', 'Diamonds', 'Dye', 'Fish']
  for (const name of names) await addGood(user, name, '1')

  expect(screen.getByRole('button', { name: 'Add a good' })).toBeDisabled()
  expect(within(goodOf(goods()[0]!)).queryByRole('option', { name: 'Fish' })).not.toBeInTheDocument()
  expect(within(goodOf(goods()[0]!)).getByRole('option', { name: 'Agate' })).toBeInTheDocument()
})

test('goods the server refuses are flagged on the goods on board', async () => {
  const { user } = openAsMember('/prices')
  const detail = 'The goods on board weigh more than the capacity.'
  server.use(
    http.get('/api/v1/routes', () =>
      HttpResponse.json(
        { type: '/problems/validation', title: 'Unprocessable Entity', status: 422, detail },
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    ),
  )
  await user.click(screen.getByRole('link', { name: 'Routes' }))
  await openNextMove(user)
  await user.selectOptions(startCity(), 'Calicut')
  await user.type(capacity(), '1000')
  await addGood(user, 'Dye', '40')
  await user.click(find())

  const onBoard = within(screen.getByRole('group', { name: 'Goods on board' }))
  expect(await onBoard.findByRole('alert')).toHaveTextContent(detail)
  expect(screen.queryByText('The routes could not be loaded.')).not.toBeInTheDocument()

  await user.type(quantityOf(goods()[0]!), '{Backspace}')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

// ---- The inputs in the URL ----

const query = () => [...new URLSearchParams(location.search)].map(([k, v]) => `${k}=${v}`)

test('a link to "Best routes" reproduces its inputs and its routes', async () => {
  const { user, unmount } = openAsMember('/routes')
  await user.type(capacity(), '12000')
  await setSailings(user, '3')
  await user.click(modeOption('Restocked'))
  await user.click(find())
  await loaded()
  expect(query()).toEqual(['capacity=12000', 'legs=3', 'stock=restock'])
  const found = cards().map((card) => card.textContent)
  unmount()

  const { requests } = renderApp(location.pathname + location.search)
  await loaded()

  expect(routeQueries(requests)).toEqual([['capacity=12000', 'legs=3', 'limit=10', 'stock=restock']])
  expect(cards().map((card) => card.textContent)).toEqual(found)
  expect(capacity()).toHaveValue('12000')
  expect(sailings()).toHaveValue('3')
  expect(modeOption('Restocked')).toBeChecked()
})

test('a link to "Next move" reproduces its inputs and its routes', async () => {
  const { user, unmount } = openAsMember('/routes?tab=next')
  await user.selectOptions(startCity(), 'Santo Domingo')
  await user.type(capacity(), '12000')
  await addGood(user, 'Tea Leaves', '40')
  await addGood(user, 'Dye', '7')
  await user.click(more())
  await user.click(find())
  await loaded()
  expect(query()).toEqual(['tab=next', 'from=Santo Domingo', 'capacity=12000', 'legs=2', 'items=Tea Leaves:40', 'items=Dye:7'])
  const found = cards().map((card) => card.textContent)
  unmount()

  renderApp(location.pathname + location.search)
  await loaded()

  expect(cards().map((card) => card.textContent)).toEqual(found)
  expect(screen.getByRole('tab', { name: 'Next move' })).toHaveAttribute('aria-selected', 'true')
  expect(startCity()).toHaveValue('Santo Domingo')
  expect(capacity()).toHaveValue('12000')
  expect(goodsOnBoard()).toEqual([
    ['Tea Leaves', '40'],
    ['Dye', '7'],
  ])
})

test('a link with 10 sailings reproduces its question', async () => {
  const { requests } = openAsMember('/routes?capacity=900&legs=10')
  await loaded()

  expect(routeQueries(requests)).toEqual([['capacity=900', 'legs=10', 'limit=10', 'stock=current']])
  expect(sailings()).toHaveValue('10')
  expect(more()).toBeDisabled()
})

test('a link with a start city is a "Next move", and values that mean nothing are ignored', async () => {
  const { requests } = openAsMember('/routes?from=Calicut&capacity=900&legs=11&items=Moonstone:3&items=Dye&items=Dye:2&items=Dye:3')
  await loaded()

  expect(routeQueries(requests)).toEqual([['capacity=900', 'from=Calicut', 'items=Dye:5', 'legs=1', 'limit=10', 'stock=current']])
})

test.each(['stock=everything', 'use_stock=false', 'stock=current', 'stock='])('a link with %s opens with "Current stock"', async (param) => {
  const { requests } = openAsMember(`/routes?capacity=900&${param}`)
  await loaded()

  expect(routeQueries(requests)).toEqual([['capacity=900', 'legs=2', 'limit=10', 'stock=current']])
  expect(modeOption('Current stock')).toBeChecked()
})

test('a link with more on board than the ship carries is not sent, but flagged', async () => {
  const { requests } = openAsMember('/routes?from=Calicut&capacity=100&items=Dye:6')

  expect(screen.getByRole('alert')).toHaveTextContent('20 more than your ship carries.')
  expect(find()).toBeDisabled()
  expect(routeQueries(requests)).toEqual([])
})

test('Back leads to the question before, with its routes', async () => {
  const { user, requests } = openAsMember('/routes?capacity=12000')
  await loaded()
  await user.clear(capacity())
  await user.type(capacity(), '500')
  await user.click(find())
  await waitFor(() => expect(routeQueries(requests)).toHaveLength(2))

  history.back()

  await waitFor(() => expect(capacity()).toHaveValue('12000'))
  await waitFor(() => expect(routeQueries(requests).at(-1)).toContain('capacity=12000'))
})

test('inputs that were not asked with are gone after Back and Forward: the form shows what the routes answer', async () => {
  const { user, requests } = openAsMember('/routes?capacity=500')
  await waitFor(() => expect(routeQueries(requests)).toHaveLength(1))
  await user.clear(capacity())
  await user.type(capacity(), '12000')
  await user.click(find())
  await waitFor(() => expect(routeQueries(requests)).toHaveLength(2))
  await user.clear(capacity())
  await user.type(capacity(), '77')

  history.back()
  await waitFor(() => expect(capacity()).toHaveValue('500'))
  history.forward()

  await waitFor(() => expect(location.search).toBe('?capacity=12000'))
  await waitFor(() => expect(capacity()).toHaveValue('12000'))
})

// ---- Switching tabs ----

test('switching tabs carries over the capacity and calculation mode typed, and resets sailings to the new tab\'s default', async () => {
  const { user, requests } = openAsMember('/routes')
  await user.type(capacity(), '900')
  await setSailings(user, '5')
  await user.click(modeOption('No stock limit'))

  await openNextMove(user)
  expect(capacity()).toHaveValue('900')
  expect(modeOption('No stock limit')).toBeChecked()
  expect(screen.getByText(NO_STOCK_LIMIT)).toBeVisible()
  expect(sailings()).toHaveValue('1')
  expect(startCity()).toHaveValue('')
  expect(goodsOnBoard()).toEqual([])
  expect(query()).toEqual(['tab=next'])
  expect(routeQueries(requests)).toEqual([])

  await user.selectOptions(startCity(), 'Calicut')
  await addGood(user, 'Tobacco', '5')
  await user.clear(capacity())
  await user.type(capacity(), '700')
  await user.click(modeOption('Restocked'))
  await user.click(screen.getByRole('tab', { name: 'Best routes' }))

  expect(capacity()).toHaveValue('700')
  expect(modeOption('Restocked')).toBeChecked()
  expect(sailings()).toHaveValue('2')
  expect(query()).toEqual([])

  await openNextMove(user)
  expect(startCity()).toHaveValue('')
  expect(goodsOnBoard()).toEqual([])
})

test('switching tabs after asking carries over the capacity and calculation mode asked with', async () => {
  const { user } = openAsMember('/routes?capacity=900&legs=4&stock=restock')
  await loaded()

  await openNextMove(user)

  expect(capacity()).toHaveValue('900')
  expect(modeOption('Restocked')).toBeChecked()
  expect(sailings()).toHaveValue('1')
  expect(query()).toEqual(['tab=next'])
})

test('Back and Forward step through the questions asked on both tabs', async () => {
  const { user, requests } = openAsMember('/routes')
  await user.type(capacity(), '900')
  await user.click(find())
  await loaded()
  await openNextMove(user)
  await user.selectOptions(startCity(), 'Calicut')
  await user.click(find())
  await waitFor(() => expect(routeQueries(requests)).toHaveLength(2))
  expect(query()).toEqual(['tab=next', 'from=Calicut', 'capacity=900'])

  history.back()
  await waitFor(() => expect(query()).toEqual(['tab=next']))
  history.back()
  await waitFor(() => expect(query()).toEqual(['capacity=900']))
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Best routes' })).toHaveAttribute('aria-selected', 'true'))
  expect(capacity()).toHaveValue('900')
  await waitFor(() => expect(routeQueries(requests).at(-1)).toEqual(['capacity=900', 'legs=2', 'limit=10', 'stock=current']))

  history.forward()
  await waitFor(() => expect(query()).toEqual(['tab=next']))
  history.forward()
  await waitFor(() => expect(query()).toEqual(['tab=next', 'from=Calicut', 'capacity=900']))
  await waitFor(() => expect(startCity()).toHaveValue('Calicut'))
  await waitFor(() => expect(routeQueries(requests).at(-1)).toContain('from=Calicut'))
})

// ---- Nothing kept on the device ----

/** Everything in local storage. */
const stored = () => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))

test('the analyzer writes nothing to local storage', async () => {
  storeAlliances(NORTHERN)
  const before = stored()
  const { user, requests } = renderApp('/routes')

  await user.type(capacity(), '900')
  await user.click(modeOption('Restocked'))
  await user.click(find())
  await loaded()
  await openNextMove(user)
  await user.selectOptions(startCity(), 'Calicut')
  await addGood(user, 'Tobacco', '5')
  await user.click(find())
  await waitFor(() => expect(routeQueries(requests)).toHaveLength(2))

  expect(stored()).toEqual(before)
})

test('a fresh "/routes" has an empty form with the default sailings and "Current stock", on both tabs', async () => {
  const { user, requests } = openAsMember('/routes')
  expect(capacity()).toHaveValue('')
  expect(sailings()).toHaveValue('2')
  expect(modeOption('Current stock')).toBeChecked()

  await openNextMove(user)
  expect(startCity()).toHaveValue('')
  expect(capacity()).toHaveValue('')
  expect(sailings()).toHaveValue('1')
  expect(modeOption('Current stock')).toBeChecked()
  expect(goodsOnBoard()).toEqual([])
  expect(routeQueries(requests)).toEqual([])
})

test('the ship an older version kept on the device is removed, and does not fill in the form', async () => {
  localStorage.setItem('uw.ship', JSON.stringify({ capacity: '12000', from: 'Calicut', goods: [{ item: 'Tobacco', quantity: '120' }] }))
  const { requests } = openAsMember('/routes?tab=next')

  await waitFor(() => expect(localStorage.getItem('uw.ship')).toBeNull())
  expect(startCity()).toHaveValue('')
  expect(capacity()).toHaveValue('')
  expect(goodsOnBoard()).toEqual([])
  expect(routeQueries(requests)).toEqual([])
})

// ---- The routes ----

/** Opens a page with these prices and no others. */
function openMarket(url: string, market: Market) {
  const backend = createFakeBackend()
  setMarket(backend, market)
  return openAsMember(url, { backend })
}

/** Tobacco weighs 50 a unit, Dye 20. */
const THREE_CITIES: Market = {
  Lisbon: { Tobacco: [400, 1000] },
  Boston: { Tobacco: [500, null], Dye: [200, 5000] },
  Edo: { Tobacco: [450, null], Dye: [300, null] },
}

test('a route tells what to sell and then buy at every stop, and what it gains', async () => {
  openMarket('/routes?capacity=1000', THREE_CITIES)
  await loaded()

  const best = within(screen.getByRole('article', { name: '1. Lisbon → Boston → Edo' }))
  expect(best.getByText('Net gain').nextSibling).toHaveTextContent('7,000')
  expect(best.getByText('Per capacity').nextSibling).toHaveTextContent('7.00')
  const stops = best.getAllByRole('heading', { level: 3 }).map((city) => spoken(city.parentElement!))
  expect(stops).toEqual([
    'LisbonBuyTobacco 20 units at 400 each, 8,000',
    'BostonSellTobacco 20 units at 500 each, 10,000then buyDye 50 units at 200 each, 10,000',
    'EdoSellDye 50 units at 300 each, 15,000',
  ])
})

test('a trade line marks the quantity with a crate, and the price and the total with a coin', async () => {
  openMarket('/routes?capacity=1000', THREE_CITIES)
  await loaded()

  const [bought] = within(cards()[0]!).getAllByRole('list', { name: 'Buy' })
  expect(withIcons(within(bought!).getByRole('listitem'))).toBe('Tobacco [crate]20 units at [coin]400 each, = [coin]8,000')
})

test('the price of a trade that is no longer among the prices is plain text', async () => {
  const backend = createFakeBackend()
  setMarket(backend, THREE_CITIES)
  backend.handlers.unshift(http.get('/api/v1/prices', () => HttpResponse.json({ valid_until: '2099-01-01T00:00:00Z', prices: [] })))
  openAsMember('/routes?capacity=1000', { backend })
  await loaded()

  const [bought] = within(cards()[0]!).getAllByRole('list', { name: 'Buy' })
  const line = within(bought!).getByRole('listitem')
  expect(spoken(line)).toBe('Tobacco 20 units at 400 each, 8,000')
  expect(withIcons(line)).toContain('[coin]400')
  expect(within(line).queryByRole('button')).not.toBeInTheDocument()
})

const CUT_SHORT = /^The search took too long and stopped early: these routes have at most \d+ sailings?, not the \d+ asked for\.$/

test('routes cut short by the time limit say so, with how many sailings they have at most', async () => {
  const { user } = openMarket('/routes?capacity=1000', THREE_CITIES)
  await loaded()
  expect(screen.queryByText(CUT_SHORT)).not.toBeInTheDocument()
  const route = {
    rank: 1,
    net_gain: 2000,
    gain_per_capacity: 2,
    stops: [
      { city: 'Lisbon', sell: [], buy: [{ item: 'Tobacco', quantity: 20, price: 400, amount: 8000 }] },
      { city: 'Boston', sell: [{ item: 'Tobacco', quantity: 20, price: 500, amount: 10000 }], buy: [] },
    ],
    warnings: [],
  }
  server.use(
    http.get('/api/v1/routes', () => HttpResponse.json({ valid_until: '2099-01-01T00:00:00Z', searched_legs: 6, routes: [route] }), {
      once: true,
    }),
  )

  await setSailings(user, '10')
  await user.click(find())

  expect(await screen.findByText(CUT_SHORT)).toHaveTextContent(
    'The search took too long and stopped early: these routes have at most 6 sailings, not the 10 asked for.',
  )
  expect(cards()).toHaveLength(1)
})

test("a route shows its warnings", async () => {
  openAsMember('/routes?capacity=5000000')
  await loaded()

  expect(screen.getAllByText('Price for Pearls in Boston has conflicting readings').length).toBeGreaterThan(0)
})

test('"Show more" asks for ten more routes at a time, up to 50, and keeps the ones there are', async () => {
  const { user, requests } = openAsMember('/routes?capacity=12000')
  await loaded()
  const first = cards().map((card) => card.textContent)
  const more = () => screen.queryByRole('button', { name: 'Show more' })

  await user.click(more()!)
  expect(cards().length).toBeGreaterThanOrEqual(10)
  await waitFor(() => expect(cards()).toHaveLength(20))
  expect(cards().slice(0, 10).map((card) => card.textContent)).toEqual(first)

  for (const count of [30, 40, 50]) {
    await user.click(more()!)
    await waitFor(() => expect(cards()).toHaveLength(count))
  }
  expect(more()).not.toBeInTheDocument()
  expect(routeQueries(requests).map((q) => q.find((p) => p.startsWith('limit=')))).toEqual(['limit=10', 'limit=20', 'limit=30', 'limit=40', 'limit=50'])
})

test('there is no "Show more" when there are no more', async () => {
  openMarket('/routes?capacity=1000', THREE_CITIES)
  await loaded()

  expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
})

test('when more routes cannot be loaded the first ones stay, and it can be tried again', async () => {
  const { user } = openAsMember('/routes?capacity=12000')
  await loaded()
  server.use(http.get('/api/v1/routes', () => HttpResponse.error(), { once: true }))

  await user.click(screen.getByRole('button', { name: 'Show more' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('More routes could not be loaded.')
  expect(cards()).toHaveLength(10)
  await user.click(screen.getByRole('button', { name: 'Show more' }))
  await waitFor(() => expect(cards()).toHaveLength(20))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('routes that could not be loaded can be asked for again', async () => {
  const { user } = openAsMember('/prices')
  server.use(http.get('/api/v1/routes', () => HttpResponse.error(), { once: true }))
  await user.click(screen.getByRole('link', { name: 'Routes' }))
  await user.type(capacity(), '12000')
  await user.click(find())

  expect(await screen.findByText('The routes could not be loaded.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Try again' }))

  await loaded()
})

test('a trade price opens the source it was read from', async () => {
  const { user } = openMarket('/routes?capacity=1000', THREE_CITIES)
  await loaded()
  const best = within(cards()[0]!)

  await user.click(best.getByRole('button', { name: '500', description: 'Source of Tobacco in Boston' }))

  const source = within(await screen.findByRole('dialog', { name: 'Tobacco in Boston' }))
  expect(source.getByText('at 500')).toBeInTheDocument()
  expect(await source.findByRole('link', { name: 'Open upload' })).toHaveAttribute('href', `/uploads/${SEED_MEDIA[0].id}?reading=r_002`)
})

test('after the reset the routes of the old prices are gone', async () => {
  startAt('2026-12-01T13:50:00Z')
  openAsMember('/routes?capacity=12000')
  await loaded()

  await passSeconds(11 * 60)

  expect(await screen.findByText('There are no prices yet this cycle.')).toBeInTheDocument()
  expect(screen.queryByRole('list', { name: 'Routes' })).not.toBeInTheDocument()
})

test('routes from before a reset are asked for again soon, when their prices came after it', async () => {
  startAt('2026-12-01T14:00:00Z')
  const { user, requests } = openMarket('/routes', {})
  server.use(
    http.get('/api/v1/routes', () => HttpResponse.json({ valid_until: '2026-12-01T14:00:00.000Z', routes: [] }), { once: true }),
  )
  await user.type(capacity(), '1000')
  await user.click(find())
  await screen.findByText('There are no prices yet this cycle.')
  expect(routeQueries(requests)).toHaveLength(1)

  await passSeconds(60)

  expect(routeQueries(requests)).toHaveLength(2)
})

// ---- No routes ----

test.each<[string, string, Market]>([
  ['no price at all', 'There are no prices yet this cycle.', {}],
  ['one city only', 'Only Boston has prices this cycle. A route needs prices in two cities.', { Boston: { Tobacco: [400, 10] } }],
])('without routes the page says why: %s', async (_, reason, market) => {
  openMarket('/routes?capacity=1000', market)

  expect(await screen.findByText(reason)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Upload screenshots' })).toHaveAttribute('href', '/uploads')
  expect(screen.queryByRole('list', { name: 'Routes' })).not.toBeInTheDocument()
})

test.each([
  ['Current stock', '', 'is known to have in stock'],
  ['No stock limit', '&stock=ignore', 'is known to sell'],
  ['Restocked', '&stock=restock', 'has stocked this cycle'],
])('when no trade gains anything in "%s", the page names what limits buying', async (_, param, limit) => {
  openMarket(`/routes?capacity=1000${param}`, { Lisbon: { Tobacco: [400, null] }, Boston: { Tobacco: [500, 10] } })

  expect(
    await screen.findByText(`No trade gains anything: no good that a city ${limit}, and that fits your ship, sells for more in another one.`),
  ).toBeInTheDocument()
})

test('from a start city with nothing to gain in reach, the page does not claim that of every city', async () => {
  const { user } = openMarket('/routes?capacity=1000&from=Boston', { Lisbon: { Tobacco: [400, 10] }, Boston: { Tobacco: [500, 10] } })
  expect(await screen.findByText('No route from Boston with at most 1 sailing gains anything. Try more sailings.')).toBeInTheDocument()

  await user.click(more())
  await user.click(find())
  expect(await screen.findByRole('article', { name: '1. Boston → Lisbon → Boston' })).toBeInTheDocument()
})

test('from a start city without prices, the page says that', async () => {
  openMarket('/routes?capacity=1000&from=Edo', { Lisbon: { Tobacco: [400, 10] }, Boston: { Tobacco: [500, 10] } })

  expect(await screen.findByText("There are no prices for Edo yet this cycle, so it isn't known what to buy there.")).toBeInTheDocument()
})
