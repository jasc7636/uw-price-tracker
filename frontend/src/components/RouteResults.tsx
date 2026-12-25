import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, MAX_ROUTES } from '../api/client'
import { useApi } from '../api/context'
import type { Price, Route, RouteQuestion, StockMode } from '../api/types'
import { MAX_LEGS } from '../lib/analyzerView'
import { findRoute, routeKey } from '../lib/routeMap'
import { useCycleData } from '../lib/useCycleData'
import { useFollowed } from '../lib/useFollowed'
import { useOpenPrice } from '../lib/useOpenPrice'
import { Button, ButtonLink } from './Button'
import { ErrorText } from './ErrorText'
import { LoadState } from './LoadState'
import { RouteCard } from './RouteCard'
import { RoutePreview } from './RoutePreview'
import styles from './RouteResults.module.scss'
import { SourceSheet } from './SourceSheet'

/** How many routes there are at first, and how many "Show more" adds. */
const PAGE = 10

/** What a city must be known for to buy a good there, in each calculation mode. */
const BUYABLE: Record<StockMode, string> = {
  ignore: 'is known to sell',
  current: 'is known to have in stock',
  restock: 'has stocked this cycle',
}

/** Why there are no routes. */
function whyNone(prices: Price[], { from, legs, onBoard, stock }: RouteQuestion): string {
  const cities = new Set(prices.map((p) => p.city))
  const [first] = cities
  if (!first) return 'There are no prices yet this cycle.'
  if (cities.size === 1 && (!from || from === first)) return `Only ${first} has prices this cycle. A route needs prices in two cities.`
  if (from && !cities.has(from) && onBoard.length === 0) {
    return `There are no prices for ${from} yet this cycle, so it isn't known what to buy there.`
  }
  if (from) {
    const more = legs < MAX_LEGS ? ' Try more sailings.' : ''
    return `No route from ${from} with at most ${legs} ${legs === 1 ? 'sailing' : 'sailings'} gains anything.${more}`
  }
  return `No trade gains anything: no good that a city ${BUYABLE[stock]}, and that fits your ship, sells for more in another one.`
}

/** Tells that the routes have fewer sailings than asked for, because the server's search ran out of time; null if not. */
function cutShort(searchedLegs: number, { legs }: RouteQuestion): string | null {
  if (searchedLegs >= legs) return null
  const sailings = `${searchedLegs} ${searchedLegs === 1 ? 'sailing' : 'sailings'}`
  return `The search took too long and stopped early: these routes have at most ${sailings}, not the ${legs} asked for.`
}

/** The routes that answer a question, and the prices they were made from. */
function useRoutes(question: RouteQuestion) {
  const api = useApi()
  /** How many routes the next request asks for. */
  const limit = useRef(PAGE)
  const load = useCallback(async () => {
    const asked = limit.current
    const [answer, { prices, valid_until }] = await Promise.all([
      // A refusal is an answer too: asking the same again would change nothing.
      api.listRoutes(question, asked).catch((error: unknown) => {
        if (error instanceof ApiError && (error.status === 400 || error.status === 422)) return error
        throw error
      }),
      api.listPrices(),
    ])
    if (answer instanceof ApiError) {
      return { refusal: answer, routes: [], searchedLegs: question.legs, hasMore: false, prices, valid_until }
    }
    const { routes, searched_legs: searchedLegs } = answer
    // One of the two may be from before a reset that just happened: then both are loaded again.
    const end = answer.valid_until < valid_until ? answer.valid_until : valid_until
    return { refusal: null, routes, searchedLegs, hasMore: routes.length === asked && asked < MAX_ROUTES, prices, valid_until: end }
  }, [api, question])
  const { data, tryAgain, reload } = useCycleData(load, (found) => found.valid_until)

  /** The request for more routes than the ones in `shown`. It is over once others are shown. */
  const [more, setMore] = useState<{ shown: Route[]; failed: boolean } | null>(null)
  const showMore = async (shown: Route[]) => {
    limit.current = Math.min(shown.length + PAGE, MAX_ROUTES)
    setMore({ shown, failed: false })
    setMore((await reload()) ? null : { shown, failed: true })
  }
  const asking = data.status === 'done' && more?.shown === data.value.routes ? more : null
  return { data, tryAgain, showMore, loadingMore: asking?.failed === false, moreFailed: asking?.failed === true }
}

interface RouteResultsProps {
  question: RouteQuestion
  /** The server refused the question, and says why; null once it answers it. Must keep its identity. */
  onRefused: (error: ApiError | null) => void
}

/** The routes that answer a question, best first. Give it a key: another question starts afresh. */
export function RouteResults({ question, onRefused }: RouteResultsProps) {
  const { data, tryAgain, showMore, loadingMore, moreFailed } = useRoutes(question)
  const prices = data.status === 'done' ? data.value.prices : []
  const [openPrice, setOpenPrice] = useOpenPrice(prices)
  /** The route on the map. */
  const [preview, setPreview] = useFollowed(data.status === 'done' ? data.value.routes : [], findRoute)
  /** The button that opened it. */
  const previewButton = useRef<HTMLElement>(null)
  /** The list of the routes, or what is there instead. */
  const results = useRef<HTMLElement>(null)
  const setResults = useCallback((element: HTMLElement | null) => void (results.current = element), [])
  /** A route that is gone took its button with it. */
  const returnFocus = () => (previewButton.current?.isConnected ? previewButton : results).current?.focus()

  const refusal = data.status === 'done' ? data.value.refusal : null
  useEffect(() => onRefused(refusal), [refusal, onRefused])

  if (data.status !== 'done') {
    return (
      <div ref={setResults} className={styles.instead} tabIndex={-1}>
        <LoadState status={data.status} loading="Looking for routes…" failed="The routes could not be loaded." onTryAgain={tryAgain} />
      </div>
    )
  }
  const { routes, searchedLegs, hasMore } = data.value
  // The form tells why.
  if (refusal) return null
  const stopped = cutShort(searchedLegs, question)
  const notice = stopped && <p className={styles.cutShort}>{stopped}</p>
  if (routes.length === 0) {
    return (
      <div ref={setResults} className={styles.state} tabIndex={-1}>
        {notice}
        <p>{whyNone(prices, question)}</p>
        <ButtonLink href="/uploads" onPage>
          Upload screenshots
        </ButtonLink>
      </div>
    )
  }
  return (
    <>
      {notice}
      <ol ref={setResults} className={styles.routes} aria-label="Routes" tabIndex={-1}>
        {routes.map((route) => (
          <li key={routeKey(route)}>
            <RouteCard
              route={route}
              prices={prices}
              onOpen={setOpenPrice}
              onShowOnMap={(route, button) => {
                previewButton.current = button
                setPreview(routeKey(route))
              }}
            />
          </li>
        ))}
      </ol>
      {hasMore && (
        <div className={styles.more}>
          <Button disabled={loadingMore} onClick={() => showMore(routes)} onPage>
            {loadingMore ? 'Loading…' : 'Show more'}
          </Button>
          <ErrorText>{moreFailed && 'More routes could not be loaded.'}</ErrorText>
        </div>
      )}
      <SourceSheet price={openPrice} onClose={() => setOpenPrice(null)} />
      {preview && <RoutePreview route={preview} onBoard={question.onBoard} onClose={() => setPreview(null)} onReturnFocus={returnFocus} />}
    </>
  )
}
