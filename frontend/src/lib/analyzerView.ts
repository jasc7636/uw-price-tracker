import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'wouter'
import type { ApiError } from '../api/client'
import type { City, Item, Route, RouteQuestion, StockMode, Trade } from '../api/types'
import { formatNumber } from './format'
import { isCity, isItem, unitWeight } from './rules'
import { settleWhole } from './whole'

/** `best`: routes from anywhere. `next`: from the city the ship is in, with what it has on board. */
export type AnalyzerTab = 'best' | 'next'

/** A good on board, as it is typed: empty while it isn't chosen, or its quantity isn't known. */
export interface GoodOnBoard {
  item: Item | ''
  quantity: string
}

/** The inputs of the analyzer, as they are typed. Empty: not given. */
export interface AnalyzerInputs {
  tab: AnalyzerTab
  /** Digits. */
  capacity: string
  /** Only on "Next move". */
  from: City | ''
  /** Only on "Next move". */
  goods: GoodOnBoard[]
  /** Digits, any while typing: see `legsOf()`. */
  legs: string
  stock: StockMode
}

export const MAX_LEGS = 10
/** The server takes no more different goods on board. */
export const MAX_GOODS = 8
export const DEFAULT_LEGS: Record<AnalyzerTab, number> = { best: 2, next: 1 }
/** The calculation modes, in the order the form offers them. */
export const STOCK_MODES: StockMode[] = ['ignore', 'current', 'restock']
const DEFAULT_STOCK: StockMode = 'current'
const isStockMode = (value: string | null): value is StockMode => STOCK_MODES.includes(value as StockMode)
const isDigits = (value: string | null): value is string => value !== null && /^\d+$/.test(value)

/** What is wrong with the inputs, by input. */
export interface AnalyzerProblems {
  from?: string
  capacity?: string
  /** About the goods on board together. */
  goods?: string
  /** About each of them, in their order. */
  rows?: { item?: string; quantity?: string }[]
}

/** The inputs a query string describes. A value that means nothing is as good as missing. */
function readInputs(params: URLSearchParams): AnalyzerInputs {
  // Only "Next move" has a start city, so a link with one needs no tab.
  const tab: AnalyzerTab = params.get('tab') === 'next' || params.has('from') ? 'next' : 'best'
  const from = params.get('from')
  const capacity = params.get('capacity')
  const legs = Number(params.get('legs'))
  const stock = params.get('stock')
  const goods = new Map<Item, number>()
  for (const entry of params.getAll('items')) {
    const [, name = null, quantity] = entry.match(/^(.+):(\d+)$/) ?? []
    if (isItem(name)) goods.set(name, (goods.get(name) ?? 0) + Number(quantity))
  }
  return {
    tab,
    from: isCity(from) ? from : '',
    capacity: isDigits(capacity) ? capacity : '',
    legs: String(Number.isInteger(legs) && legs >= 1 && legs <= MAX_LEGS ? legs : DEFAULT_LEGS[tab]),
    stock: isStockMode(stock) ? stock : DEFAULT_STOCK,
    goods: [...goods].map(([item, quantity]) => ({ item, quantity: String(quantity) })),
  }
}

/** The query string of a tab that nothing was asked on yet. */
const emptyTab = (tab: AnalyzerTab) => new URLSearchParams(tab === 'next' ? { tab } : {})

/** The query string of a question. Defaults are left out. */
function writeQuestion(tab: AnalyzerTab, { from, capacity, legs, onBoard, stock }: RouteQuestion): URLSearchParams {
  const params = emptyTab(tab)
  if (from) params.set('from', from)
  params.set('capacity', String(capacity))
  if (legs !== DEFAULT_LEGS[tab]) params.set('legs', String(legs))
  if (stock !== DEFAULT_STOCK) params.set('stock', stock)
  for (const { item, quantity } of onBoard) params.append('items', `${item}:${quantity}`)
  return params
}

/** What the goods on board weigh together. Goods of unknown weight don't count, as on the server. */
export const weightOnBoard = (goods: GoodOnBoard[]) =>
  goods.reduce((sum, { item, quantity }) => sum + (item ? (unitWeight(item) ?? 0) * Number(quantity) : 0), 0)

/** The sailings asked for: those typed, brought into 1–`MAX_LEGS`, or the tab's default when none are. */
const legsOf = ({ tab, legs }: AnalyzerInputs) => settleWhole(legs, 1, MAX_LEGS, DEFAULT_LEGS[tab])

const isCount = (digits: string) => Number(digits) >= 1 && Number.isSafeInteger(Number(digits))

/**
 * What the inputs ask for: null when something is missing or wrong. What is
 * `missing` is said only once the user tried to submit, what is `wrong` at once.
 */
function checkInputs(inputs: AnalyzerInputs) {
  const { tab, from, capacity, stock, goods } = inputs
  const missing: AnalyzerProblems = {}
  if (!isCount(capacity)) missing.capacity = "Enter your ship's capacity."
  const wrong: AnalyzerProblems = {}
  const onBoard: RouteQuestion['onBoard'] = []

  if (tab === 'next') {
    if (!from) missing.from = 'Choose the city you are in.'
    const rows = goods.map(({ item, quantity }) => {
      if (!item && !quantity) return {}
      if (item && isCount(quantity)) onBoard.push({ item, quantity: Number(quantity) })
      return { item: item ? undefined : 'Choose a good.', quantity: isCount(quantity) ? undefined : 'Enter how many you have.' }
    })
    if (rows.some((row) => row.item || row.quantity)) missing.rows = rows

    const over = weightOnBoard(goods) - Number(capacity)
    if (isCount(capacity) && over > 0) wrong.goods = `${formatNumber(over)} more than your ship carries.`
    else if (onBoard.length > MAX_GOODS) wrong.goods = `At most ${MAX_GOODS} different goods can be on board.`
  }

  const ok = Object.keys(missing).length === 0 && Object.keys(wrong).length === 0
  const question: RouteQuestion | null = ok
    ? { capacity: Number(capacity), legs: legsOf(inputs), stock, from: tab === 'next' && from ? from : null, onBoard }
    : null
  return { question, missing, wrong }
}

/** A sailing of a route, and what the hold carries on it. */
export interface Sailing {
  start: City
  destination: City
  /** Bought for the sailing, in the server's order: that in which the hold is filled. */
  bought: Trade[]
  /** What is left of the goods that were on board before the route. */
  onBoard: RouteQuestion['onBoard']
}

/** The sailings of a route that begins with these goods on board. */
export function sailingsOf({ stops }: Route, onBoard: RouteQuestion['onBoard']): Sailing[] {
  const quantityIn = (trades: Trade[] | undefined, item: Item) => trades?.find((trade) => trade.item === item)?.quantity ?? 0
  let left = onBoard
  return stops.slice(1).map(({ city: destination }, i) => {
    const { city: start, sell, buy } = stops[i]!
    // A stop sells all that was bought for it. Of the same good, only what it sells beyond that was on board before.
    const bought = stops[i - 1]?.buy
    left = left
      .map(({ item, quantity }) => ({ item, quantity: quantity - Math.max(0, quantityIn(sell, item) - quantityIn(bought, item)) }))
      .filter(({ quantity }) => quantity > 0)
    return { start, destination, bought: buy, onBoard: left }
  })
}

export const isEmpty = ({ bought, onBoard }: Sailing) => bought.length === 0 && onBoard.length === 0

/**
 * The inputs of the analyzer, and the question its routes answer. The question
 * is the one in the address, so a link to it gives the same routes. Inputs get
 * there when they are submitted. Nothing is kept on the device: what the form
 * shows comes from the address, and from what was typed since.
 */
export function useAnalyzer() {
  const [params, setParams] = useSearchParams()
  const address = params.toString()
  /** Inputs that were changed but not submitted. They belong to the address they were changed at. */
  const [draft, setDraft] = useState<{ address: string; inputs: AnalyzerInputs; tried?: boolean } | null>(null)
  const [refused, setRefused] = useState<{ address: string; error: ApiError } | null>(null)

  // Back and Forward lead to a question as it was asked, not to inputs that were given up.
  useEffect(() => setDraft((now) => (now?.address === address ? now : null)), [address])

  const asked = useMemo(() => {
    const inputs = readInputs(params)
    return { inputs, question: checkInputs(inputs).question }
  }, [params])
  const changed = draft?.address === address ? draft : null
  const inputs = changed?.inputs ?? asked.inputs
  const { question, missing, wrong } = checkInputs(inputs)

  const onRefused = useCallback((error: ApiError | null) => setRefused(error && { address, error }), [address])

  return {
    inputs,
    problems: changed?.tried ? { ...missing, ...wrong } : wrong,
    question: asked.question,
    /** Identifies the question. */
    address,
    /** The server's answer when it refused the question, until the inputs are changed. */
    refusal: !changed && refused?.address === address ? refused.error : null,
    onRefused,
    /** Changes inputs, without asking with them. */
    change(now: Partial<Omit<AnalyzerInputs, 'tab'>>) {
      setDraft({ ...changed, address, inputs: { ...inputs, ...now } })
    },
    /**
     * Opens a tab with the capacity and calculation mode of this one, asked
     * with or only typed, and the new tab's default sailings. The start city
     * and goods on board stay behind. Back leads to the tab before, with its question.
     */
    openTab(tab: AnalyzerTab) {
      const next = emptyTab(tab)
      const { capacity, stock } = inputs
      setDraft({ address: next.toString(), inputs: { ...readInputs(next), capacity, stock } })
      setParams(next)
    },
    /** Asks for routes with these inputs, or shows what is missing. Back leads to the question before. */
    submit() {
      if (!question) return setDraft({ address, inputs: { ...inputs, legs: String(legsOf(inputs)) }, tried: true })
      const next = writeQuestion(inputs.tab, question)
      setDraft(null)
      if (next.toString() !== address) setParams(next)
    },
  }
}
