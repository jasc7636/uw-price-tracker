import { useCallback, useMemo, useState } from 'react'
import { useApi } from '../api/context'
import type { City, Item, Price } from '../api/types'
import { Button } from '../components/Button'
import { CityPanel } from '../components/CityPanel'
import { Select } from '../components/Field'
import { Page } from '../components/Page'
import { SourceSheet } from '../components/SourceSheet'
import { MapLegend, WorldMap } from '../components/WorldMap'
import { markCity, useMapItem } from '../lib/mapView'
import { CITIES, ITEMS } from '../lib/rules'
import { useCycleData } from '../lib/useCycleData'
import { useOpenPrice } from '../lib/useOpenPrice'
import styles from './MapPage.module.scss'

const newest = (times: string[]) => times.reduce<string | null>((last, at) => (last && Date.parse(last) >= Date.parse(at) ? last : at), null)

const NO_PRICES: Price[] = []

export function MapPage() {
  const api = useApi()
  const load = useCallback(async () => {
    const [coverage, list] = await Promise.all([api.getCoverage(), api.listPrices()])
    return { coverage: coverage.cities, ...list }
  }, [api])
  const { data, tryAgain } = useCycleData(load, (map) => map.valid_until)
  const [item, setItem] = useMapItem()

  const prices = data.status === 'done' ? data.value.prices : NO_PRICES
  const coverage = data.status === 'done' ? data.value.coverage : []
  const pricesOf = useMemo(() => {
    const byCity = new Map<City, Price[]>()
    for (const price of prices) byCity.set(price.city, [...(byCity.get(price.city) ?? []), price])
    return (city: City) => byCity.get(city) ?? NO_PRICES
  }, [prices])
  const marks = useMemo(() => CITIES.map((city) => markCity(city, pricesOf(city), item)), [pricesOf, item])
  // The order is the coverage's; which cities these are is told by the prices, as on the map.
  const missing = coverage.filter(({ city }) => pricesOf(city).length === 0).map(({ city }) => city)

  const [openPrice, setOpenPrice] = useOpenPrice(prices)
  /** The open city, and the button that opened it: it gets the focus back. */
  const [opened, setOpened] = useState<{ city: City; button: HTMLElement } | null>(null)
  const open = (city: City, button: HTMLElement) => setOpened({ city, button })
  const close = () => {
    setOpened(null)
    opened?.button.focus()
  }

  /** The newest reading with a stock, or the newest one a price comes from: not every reading has a stock. */
  const lastRead = (city: City) =>
    newest([coverage.find((c) => c.city === city)?.last_captured_at ?? [], pricesOf(city).map((p) => p.captured_at)].flat())

  return (
    <>
      <Page title="Map" subtitle="Where your alliance has prices this cycle, and where buying is good.">
        {data.status === 'loading' && <p className={styles.state}>Loading the map…</p>}
        {data.status === 'error' && (
          <div className={styles.state}>
            <p>The map could not be loaded.</p>
            <Button onClick={tryAgain} onPage>
              Try again
            </Button>
          </div>
        )}
        {data.status === 'done' && (
          <>
            <div className={styles.good}>
              <Select label="Good" value={item} onChange={(item) => setItem(item as Item | null)} options={ITEMS} allLabel="Cheapest good" />
            </div>
            <div className={styles.main}>
              <WorldMap marks={marks} opened={opened} onOpen={open} />
              <div className={styles.side}>
                {opened ? (
                  <CityPanel
                    city={opened.city}
                    prices={pricesOf(opened.city)}
                    lastRead={lastRead(opened.city)}
                    onOpenPrice={setOpenPrice}
                    onClose={close}
                  />
                ) : (
                  <p className={styles.hint}>Choose a city on the map to see its prices.</p>
                )}
              </div>
            </div>
            <MapLegend chosenGood={item !== null} />
            <section className={styles.missing} aria-labelledby="no-data-yet">
              <h2 id="no-data-yet" className={styles.heading}>
                No data yet
              </h2>
              {missing.length === 0 ? (
                <p className={styles.note}>Every city has prices this cycle.</p>
              ) : (
                <>
                  <p className={styles.note}>
                    {missing.length} of {CITIES.length} cities have no prices this cycle. A screenshot of their market fills the gap.
                  </p>
                  <ul className={styles.cities}>
                    {missing.map((city) => (
                      <li key={city}>
                        <Button size="sm" onClick={(event) => open(city, event.currentTarget)}>
                          {city}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </>
        )}
      </Page>
      <SourceSheet price={openPrice} onClose={() => setOpenPrice(null)} />
    </>
  )
}
