import { useMemo, useState } from 'react'
import { useApi } from '../api/context'
import type { Price } from '../api/types'
import { CycleBar } from '../components/CycleBar'
import { SearchField, Select } from '../components/Field'
import { Page } from '../components/Page'
import { PctRange, FULL_RANGE, type PctRangeValue } from '../components/PctRange'
import { PriceTable } from '../components/PriceTable'
import { SourceSheet } from '../components/SourceSheet'
import { Welcome } from '../components/Welcome'
import { nextSort, SORT_OPTIONS, sortPrices, type Sort } from '../lib/sort'
import { useAsync } from '../lib/useAsync'
import styles from './PricesPage.module.scss'

export function PricesPage() {
  const api = useApi()
  const data = useAsync(() => Promise.all([api.getAlliance(), api.listPrices()]), [api])
  const [welcome, setWelcome] = useState(true)
  const [query, setQuery] = useState('')
  const [city, setCity] = useState<string | null>(null)
  const [item, setItem] = useState<string | null>(null)
  const [range, setRange] = useState<PctRangeValue>(FULL_RANGE)
  const [openPrice, setOpenPrice] = useState<Price | null>(null)
  const [sort, setSort] = useState<Sort>({ key: 'pct', dir: 'desc' })

  const prices = data.status === 'done' ? data.value[1].prices : []
  const cities = useMemo(() => [...new Set(prices.map((p) => p.city))].sort(), [prices])
  const items = useMemo(() => [...new Set(prices.map((p) => p.item))].sort(), [prices])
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
  const sortValue = SORT_OPTIONS.find((o) => o.sort.key === sort.key && o.sort.dir === sort.dir)?.value ?? null

  return (
    <>
      <Page
        title="Market prices"
        subtitle="This cycle's prices from your alliance's uploads."
        before={welcome && <Welcome onDismiss={() => setWelcome(false)} />}
      >
        {data.status === 'loading' && <p className={styles.state}>Loading prices…</p>}
        {data.status === 'error' && <p className={styles.state}>Prices could not be loaded.</p>}
        {data.status === 'done' && (
          <>
            <CycleBar validUntil={data.value[1].valid_until} stats={data.value[0].stats} />
            <div className={styles.filters}>
              <SearchField value={query} onChange={setQuery} placeholder="Search a city or good" />
              <Select label="City" value={city} onChange={setCity} options={cities} allLabel="All cities" />
              <Select label="Good" value={item} onChange={setItem} options={items} allLabel="All goods" />
              <PctRange value={range} onChange={setRange} />
            </div>
            <div className={styles.listHead}>
              <p className={styles.count}>
                {shown.length} of {prices.length} prices
              </p>
              <div className={styles.sortMenu}>
                <Select
                  label="Sort by"
                  value={sortValue}
                  onChange={(v) => {
                    const option = SORT_OPTIONS.find((o) => o.value === v)
                    if (option) setSort(option.sort)
                  }}
                  options={SORT_OPTIONS}
                />
              </div>
            </div>
            <PriceTable prices={shown} sort={sort} onSort={(key) => setSort(nextSort(sort, key))} onOpen={setOpenPrice} />
          </>
        )}
      </Page>
      <SourceSheet price={openPrice} onClose={() => setOpenPrice(null)} />
    </>
  )
}
