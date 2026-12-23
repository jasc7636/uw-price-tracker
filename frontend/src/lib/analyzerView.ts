import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'wouter'
import type { ApiError } from '../api/client'
import type { Item, RouteQuestion, StockMode } from '../api/types'
import { formatNumber } from './format'
import { isCity, isItem, unitWeight } from './rules'
import { areRemembered, isDigits, NO_SHIP, readShip, rememberShip, type GoodOnBoard, type Ship } from './ship'
import { settleWhole } from './whole'

/** `best`: routes from anywhere. `next`: from the city the ship is in, with what it has on board. */
export type AnalyzerTab = 'best' | 'next'

/** The inputs of the analyzer, as they are typed. */
export interface AnalyzerInputs extends Ship {
  tab: AnalyzerTab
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

/** What is wrong with the inputs, by input. */
export interface AnalyzerProblems {
  from?: string
  capacity?: string
  /** About the goods on board together. */
  goods?: string
  /** About each of them, in their order. */
  rows?: { item?: string; quantity?: string }[]
}

/**
 * The inputs a query string describes; what it lacks comes from the ship. A
 * value that means nothing is as good as missing.
 */
function readInputs(params: URLSearchParams, ship: Ship): AnalyzerInputs {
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
    from: isCity(from) ? from : ship.from,
    capacity: isDigits(capacity) ? capacity : ship.capacity,
    legs: String(Number.isInteger(legs) && legs >= 1 && legs <= MAX_LEGS ? legs : DEFAULT_LEGS[tab]),
    stock: isStockMode(stock) ? stock : DEFAULT_STOCK,
    goods: goods.size > 0 ? [...goods].map(([item, quantity]) => ({ item, quantity: String(quantity) })) : ship.goods,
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

/**
 * The inputs of the analyzer, and the question its routes answer. The question
 * is the one in the address, so a link to it gives the same routes. Inputs get
 * there when they are submitted. Until then, those of the ship are remembered
 * on this device, and fill in what an address without a question lacks.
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
    const inputs = readInputs(params, NO_SHIP)
    const { question } = checkInputs(inputs)
    // A question is taken as it is: the sender of a link may have had nothing on board.
    return { question, inputs: question ? inputs : readInputs(params, readShip()) }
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
    /**
     * Changes inputs. The changed ones are remembered if they are the ship's.
     * But someone else's goods, from a link, don't take the place of the user's
     * own because of one change: only submit() does that.
     */
    change(now: Partial<Omit<AnalyzerInputs, 'tab'>>) {
      setDraft({ ...changed, address, inputs: { ...inputs, ...now } })
      const { legs: _legs, stock: _stock, goods, ...ship } = now
      if (goods && areRemembered(inputs.goods)) rememberShip({ goods })
      if (Object.keys(ship).length > 0) rememberShip(ship)
    },
    /** Opens a tab with the user's own ship. Back leads to the one before, with its question. */
    openTab(tab: AnalyzerTab) {
      const next = emptyTab(tab)
      const ship = readShip()
      // The capacity of a link is better than none.
      setDraft({ address: next.toString(), inputs: readInputs(next, { ...ship, capacity: ship.capacity || inputs.capacity }) })
      setParams(next)
    },
    /** Asks for routes with these inputs, or shows what is missing. Back leads to the question before. */
    submit() {
      if (!question) return setDraft({ address, inputs: { ...inputs, legs: String(legsOf(inputs)) }, tried: true })
      if (inputs.goods !== asked.inputs.goods) rememberShip({ goods: inputs.goods })
      const next = writeQuestion(inputs.tab, question)
      setDraft(null)
      if (next.toString() !== address) setParams(next)
    },
  }
}
