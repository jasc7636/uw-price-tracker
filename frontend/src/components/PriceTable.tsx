import type { Price } from '../api/types'
import { formatAgo, formatNumber, formatStock, formatWeight } from '../lib/format'
import { stockWeight } from '../lib/rules'
import type { Sort, SortKey } from '../lib/sort'
import { Badge } from './Badge'
import { Icon } from './Icon'
import { PctMeter } from './PctMeter'
import styles from './PriceTable.module.scss'
import { Tooltip } from './Tooltip'

function Flags({ price }: { price: Price }) {
  return (
    <span className={styles.badges}>
      {price.conflict && (
        <Tooltip content="Some readings of this price disagree. Open the source to compare.">
          <span tabIndex={0}>
            <Badge tone="conflict" icon="alert">
              Disputed
            </Badge>
          </span>
        </Tooltip>
      )}
      {price.edited_by && (
        <Tooltip content={`Corrected by ${price.edited_by === 'admin' ? 'an admin' : 'the uploader'}; the correction wins over OCR.`}>
          <span tabIndex={0}>
            <Badge tone="edited" icon="pencil">
              Corrected
            </Badge>
          </span>
        </Tooltip>
      )}
    </span>
  )
}

/** Units in stock and what they weigh together. */
function Stock({ price, inline }: { price: Price; inline?: boolean }) {
  if (price.current_stock === 0) return <span className={styles.soldOut}>{formatStock(0)}</span>
  if (price.current_stock == null) return <span className={styles.unknown}>{formatStock(null)}</span>
  const weight = stockWeight(price.item, price.current_stock)
  return (
    <span className={inline ? styles.stockInline : styles.stockStacked}>
      <span className={styles.stock}>{formatNumber(price.current_stock)}</span>
      {weight != null && <span className={styles.stockWeight}>{formatWeight(weight)} weight</span>}
    </span>
  )
}

function SortHeader({
  label,
  column,
  sort,
  onSort,
  numeric,
}: {
  label: string
  column: SortKey
  sort: Sort
  onSort: (key: SortKey) => void
  numeric?: boolean
}) {
  const active = sort.key === column
  return (
    <th
      className={numeric ? styles.num : undefined}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button type="button" className={`${styles.sortButton} ${active ? styles.sorted : ''}`} onClick={() => onSort(column)}>
        {label}
        <Icon name={active ? (sort.dir === 'asc' ? 'chevronUp' : 'chevronDown') : 'sortable'} />
      </button>
    </th>
  )
}

/** Prices as a list of rows, for narrow places. */
export function PriceRows({ prices, onOpen, hideCity }: { prices: Price[]; onOpen: (p: Price) => void; /** They are all of one city. */ hideCity?: boolean }) {
  return (
    <ul className={styles.list}>
      {prices.map((p) => (
        <li key={`${p.city}|${p.item}`}>
          <button type="button" className={styles.row} onClick={() => onOpen(p)}>
            <span className={styles.rowMain}>
              <span className={styles.good}>{p.item}</span>
              {!hideCity && (
                <>
                  <br />
                  <span className={styles.cityCell}>{p.city}</span>
                </>
              )}
            </span>
            <span className={styles.rowPrice}>
              <PctMeter pct={p.price_pct} size="lg" compact />
              <span className={styles.priceSmall}>at {formatNumber(p.price)}</span>
            </span>
            <span className={styles.rowMeta}>
              <Icon name="crate" />
              <Stock price={p} inline />
              <span className={styles.when}>· {formatAgo(p.captured_at)}</span>
              <Flags price={p} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export function PriceTable({
  prices,
  sort,
  onSort,
  onOpen,
}: {
  prices: Price[]
  sort: Sort
  onSort: (key: SortKey) => void
  onOpen: (p: Price) => void
}) {
  if (prices.length === 0) {
    return (
      <div className={styles.panel}>
        <p className={styles.empty}>No prices match. Upload a screenshot of that market to fill the gap.</p>
      </div>
    )
  }
  return (
    <div className={styles.panel}>
      <table className={styles.table}>
        <thead>
          <tr>
            <SortHeader label="Good" column="item" sort={sort} onSort={onSort} />
            <SortHeader label="City" column="city" sort={sort} onSort={onSort} />
            <SortHeader label="Price %" column="pct" sort={sort} onSort={onSort} />
            <th className={styles.num}>Price</th>
            <th className={styles.num}>Stock</th>
            <th />
            <th>Seen</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
          {prices.map((p) => (
            <tr key={`${p.city}|${p.item}`} onClick={() => onOpen(p)}>
              <td className={styles.good}>{p.item}</td>
              <td className={styles.cityCell}>{p.city}</td>
              <td>
                <PctMeter pct={p.price_pct} size="lg" />
              </td>
              <td className={`${styles.num} ${styles.price}`}>{formatNumber(p.price)}</td>
              <td className={styles.num}>
                <Stock price={p} />
              </td>
              <td>
                <Flags price={p} />
              </td>
              <td className={styles.when}>{formatAgo(p.captured_at)}</td>
              <td>
                <button
                  type="button"
                  className={styles.sourceButton}
                  onClick={(e) => {
                    e.stopPropagation()
                    onOpen(p)
                  }}
                >
                  <Icon name="source" />
                  {p.readings === 1 ? '1 reading' : `${p.readings} readings`}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className={styles.narrow}>
        <PriceRows prices={prices} onOpen={onOpen} />
      </div>
    </div>
  )
}
