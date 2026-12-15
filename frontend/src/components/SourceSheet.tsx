import * as Dialog from '@radix-ui/react-dialog'
import * as Tabs from '@radix-ui/react-tabs'
import { useApi } from '../api/context'
import type { Price, ReadingRef } from '../api/types'
import { formatNumber, formatStock, formatWeight } from '../lib/format'
import { stockWeight } from '../lib/rules'
import { useAsync } from '../lib/useAsync'
import { AllReadings } from './AllReadings'
import { Badge } from './Badge'
import { Button } from './Button'
import { Icon } from './Icon'
import { PctMeter } from './PctMeter'
import { ReadingSource, type ReadingAspect } from './ReadingSource'
import styles from './SourceSheet.module.scss'

type Role = 'price' | 'current stock' | 'max stock'
const ASPECT: Record<Role, ReadingAspect> = { price: 'price', 'current stock': 'stock', 'max stock': 'stock' }

type Source = { ref: ReadingRef; roles: Role[] }

/** The readings a price points to, one entry per distinct reading. */
function sourcesOf(price: Price): Source[] {
  const refs: [Role, ReadingRef | null | undefined][] = [
    ['price', price.price_source],
    ['current stock', price.current_stock_source],
    ['max stock', price.max_stock_source],
  ]
  const sources: Source[] = []
  for (const [role, ref] of refs) {
    if (!ref) continue
    const same = sources.find((s) => s.ref.observation_id === ref.observation_id && s.ref.reading_id === ref.reading_id)
    if (same) same.roles.push(role)
    else sources.push({ ref, roles: [role] })
  }
  return sources
}

const sentence = (roles: Role[]) => {
  const text = roles.join(' & ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function SourceView({ source }: { source: Source }) {
  const api = useApi()
  const { observation_id, reading_id } = source.ref
  const state = useAsync(() => api.getObservation(observation_id), [api, observation_id])
  if (state.status === 'loading') return <p className={styles.loading}>Loading the upload…</p>
  if (state.status === 'error') return <p className={styles.loading}>This upload could not be loaded.</p>
  const reading = state.value.readings.find((r) => r.id === reading_id)
  if (!reading) return <p className={styles.loading}>The reading is no longer there.</p>
  const aspects = [...new Set(source.roles.map((role) => ASPECT[role]))]
  return <ReadingSource observation={state.value} reading={reading} aspects={aspects} />
}

export function SourceSheet({ price, onClose }: { price: Price | null; onClose: () => void }) {
  const sources = price ? sourcesOf(price) : []
  return (
    <Dialog.Root open={price != null} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.scrim} />
        <Dialog.Content className={styles.sheet} aria-describedby={undefined}>
          {price && (
            <>
              <header className={styles.head}>
                <div>
                  <div className={styles.eyebrow}>Where this price comes from</div>
                  <Dialog.Title className={styles.title}>
                    {price.item} in {price.city}
                  </Dialog.Title>
                </div>
                <Dialog.Close asChild>
                  <Button variant="ghost" icon="close" aria-label="Close" />
                </Dialog.Close>
                <div className={styles.facts}>
                  <PctMeter pct={price.price_pct} size="xl" />
                  <span className={styles.price}>at {formatNumber(price.price)}</span>
                  <span className={styles.stock}>
                    <Icon name="crate" /> {formatStock(price.current_stock)}
                    {stockWeight(price.item, price.current_stock) != null &&
                      ` · ${formatWeight(stockWeight(price.item, price.current_stock)!)} weight`}
                    {price.max_stock != null && price.max_stock !== price.current_stock && ` (max ${formatNumber(price.max_stock)})`}
                  </span>
                  {price.conflict && (
                    <Badge tone="conflict" icon="alert">
                      Disputed
                    </Badge>
                  )}
                  {price.edited_by && (
                    <Badge tone="edited" icon="pencil">
                      Corrected
                    </Badge>
                  )}
                </div>
                <p className={styles.consensus}>
                  {price.readings === 1
                    ? 'One reading this cycle.'
                    : price.conflict
                      ? `${price.readings} readings this cycle; some disagree. ${price.edited_by ? 'The correction wins.' : 'The most confident value wins.'}`
                      : `${price.readings} readings this cycle, all agreeing.`}
                </p>
              </header>
              {/* A price that changed loads its readings again: whether they agree may have changed too. */}
              <div key={JSON.stringify(price)} className={styles.body}>
                {sources.length > 1 || price.conflict ? (
                  <Tabs.Root defaultValue="0">
                    <Tabs.List className={styles.tabs} aria-label="Sources">
                      {sources.map((s, i) => (
                        <Tabs.Trigger key={i} value={String(i)} className={styles.tab}>
                          {sentence(s.roles)}
                        </Tabs.Trigger>
                      ))}
                      {price.conflict && (
                        <Tabs.Trigger value="all" className={styles.tab}>
                          All readings ({price.readings})
                        </Tabs.Trigger>
                      )}
                    </Tabs.List>
                    {sources.map((s, i) => (
                      <Tabs.Content key={i} value={String(i)} className={styles.tabPanel}>
                        <SourceView source={s} />
                      </Tabs.Content>
                    ))}
                    {price.conflict && (
                      <Tabs.Content value="all" className={styles.tabPanel}>
                        <AllReadings price={price} />
                      </Tabs.Content>
                    )}
                  </Tabs.Root>
                ) : (
                  sources[0] && <SourceView source={sources[0]} />
                )}
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
