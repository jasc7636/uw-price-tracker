import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApi } from '../api/context'
import type { City, Item, Price } from '../api/types'
import { Button } from '../components/Button'
import { CsvDownload } from '../components/CsvDownload'
import { CycleBar } from '../components/CycleBar'
import { SearchField, Select } from '../components/Field'
import { Page } from '../components/Page'
import { PctRange } from '../components/PctRange'
import { PriceTable } from '../components/PriceTable'
import { SourceSheet } from '../components/SourceSheet'
import { Welcome } from '../components/Welcome'
import { useMarketView } from '../lib/marketView'
import { nextSort, SORT_OPTIONS, sortOption, sortPrices } from '../lib/sort'
import { useCycleData } from '../lib/useCycleData'
import styles from './PricesPage.module.scss'

/** The names a filter offers: those with a price, and the chosen one, which a link may bring without any. */
const choices = (names: string[], chosen: string | null) => [...new Set(chosen ? [...names, chosen] : names)].sort()

export function PricesPage() {
  const api = useApi()
  const load = useCallback(async () => {
    const [alliance, list] = await Promise.all([api.getAlliance(), api.listPrices()])
    return { stats: alliance.stats, ...list }
  }, [api])
  const { data, tryAgain } = useCycleData(load, (market) => market.valid_until)
  const [{ query, city, item, range, sort }, changeView] = useMarketView()
  const [opened, setOpened] = useState<Price | null>(null)

  const prices = data.status === 'done' ? data.value.prices : []
  // The open source follows its price, and closes when the price is gone, so that a later one doesn't open it again.
  const openPrice = prices.find((p) => p.city === opened?.city && p.item === opened.item) ?? null
  useEffect(() => {
    if (!openPrice) setOpened(null)
  }, [openPrice])

  const cities = useMemo(() => choices(prices.map((p) => p.city), city), [prices, city])
  const items = useMemo(() => choices(prices.map((p) => p.item), item), [prices, item])
  const filtered = prices.filter((p) => {
    const q = query.trim().toLowerCase()
    return (
      (!q || p.city.toLowerCase().includes(q) || p.item.toLowerCase().includes(q)) &&
      (!city || p.city === city) &&
      (!item || p.item === item) &&
      p.price_pct >= range[0] &&
      p.price_pct <= range[1]
    )
  })
  const shown = sortPrices(filtered, sort)

  return (
    <>
      <Page
        title="Market prices"
        subtitle="This cycle's prices from your alliance's uploads."
        before={<Welcome />}
      >
        {data.status === 'loading' && <p className={styles.state}>Loading prices…</p>}
        {data.status === 'error' && (
          <div className={styles.state}>
            <p>Prices could not be loaded.</p>
            <Button onClick={tryAgain} onPage>
              Try again
            </Button>
          </div>
        )}
        {data.status === 'done' && (
          <>
            <CycleBar validUntil={data.value.valid_until} stats={data.value.stats} />
            <div className={styles.filters}>
              <SearchField value={query} onChange={(query) => changeView({ query })} placeholder="Search a city or good" />
              <Select label="City" value={city} onChange={(city) => changeView({ city: city as City | null })} options={cities} allLabel="All cities" />
              <Select label="Good" value={item} onChange={(item) => changeView({ item: item as Item | null })} options={items} allLabel="All goods" />
              <PctRange value={range} onChange={(range) => changeView({ range })} />
            </div>
            <div className={styles.listHead}>
              <p className={styles.count}>
                {shown.length} of {prices.length} prices
              </p>
              <div className={styles.sortMenu}>
                <Select
                  label="Sort by"
                  value={sortOption(sort).value}
                  onChange={(v) => {
                    const option = SORT_OPTIONS.find((o) => o.value === v)
                    if (option) changeView({ sort: option.sort })
                  }}
                  options={SORT_OPTIONS}
                />
              </div>
              <CsvDownload />
            </div>
            <PriceTable prices={shown} sort={sort} onSort={(key) => changeView({ sort: nextSort(sort, key) })} onOpen={setOpened} />
          </>
        )}
      </Page>
      <SourceSheet price={openPrice} onClose={() => setOpened(null)} />
    </>
  )
}
