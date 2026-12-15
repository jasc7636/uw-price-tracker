import * as Dialog from '@radix-ui/react-dialog'
import * as Tabs from '@radix-ui/react-tabs'
import { useApi } from '../api/context'
import type { BBox, Price, ReadingRef } from '../api/types'
import { formatDateTime, formatFrameTime, formatNumber, formatStock, formatWeight, SCREEN_LABEL } from '../lib/format'
import { stockWeight } from '../lib/rules'
import { useAsync } from '../lib/useAsync'
import { Badge } from './Badge'
import { Button } from './Button'
import { Icon } from './Icon'
import { MediaFrame } from './MediaFrame'
import { PctMeter } from './PctMeter'
import { ReadingFacts, type ReadingField } from './ReadingFacts'
import styles from './SourceSheet.module.scss'

type Role = 'price' | 'current stock' | 'max stock'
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

const REASON: Record<string, string> = {
  city_unmatched: 'city not recognised',
  item_unmatched: 'good not recognised',
  no_price: 'no price read',
  implausible: 'implausible values',
}

function SourceView({ source }: { source: Source }) {
  const api = useApi()
  const state = useAsync(() => api.getObservation(source.ref.observation_id), [source.ref.observation_id])
  if (state.status === 'loading') return <p className={styles.loading}>Loading the upload…</p>
  if (state.status === 'error') return <p className={styles.loading}>This upload could not be loaded.</p>
  const obs = state.value
  const reading = obs.readings.find((r) => r.id === source.ref.reading_id)
  if (!reading || !reading.location || !obs.media_url) return <p className={styles.loading}>The reading is no longer there.</p>

  const frameMs = reading.location.frame_ms ?? null
  const others = obs.readings
    .filter((r) => r.id !== reading.id && r.location && (r.location.frame_ms ?? null) === frameMs)
    .map((r) => r.location!.bbox as BBox)
  const highlight: ReadingField[] = [
    ...(source.roles.includes('price') ? (['price', 'price_pct'] as const) : []),
    ...(source.roles.some((r) => r.includes('stock')) ? (['stock'] as const) : []),
  ]
  const label = [
    source.roles.includes('price') && reading.price_pct?.value != null && `${reading.price_pct.value}% (${formatNumber(reading.price?.value ?? 0)})`,
    source.roles.some((r) => r.includes('stock')) && `stock ${formatStock(reading.stock?.value)}`,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className={styles.source}>
      <div className={styles.fileLine}>
        <div className={styles.file}>
          <Icon name={obs.kind === 'video' ? 'film' : 'image'} />
          <div>
            <div className={styles.fileName}>{obs.file_name}</div>
            <div className={styles.fileMeta}>
              {reading.screen ? SCREEN_LABEL[reading.screen] : 'Added by hand'} · captured {formatDateTime(obs.captured_at)}
              {frameMs != null && ` · frame at ${formatFrameTime(frameMs)}`}
            </div>
          </div>
        </div>
      </div>

      <MediaFrame
        src={api.mediaUrl(obs.media_url)}
        kind={obs.kind}
        frameMs={frameMs}
        focus={reading.location.bbox as BBox}
        others={others}
        label={label}
      />

      <div className={styles.status}>
        {reading.status === 'current' && (
          <Badge tone="ok" icon="check">
            Agrees with the price
          </Badge>
        )}
        {reading.status === 'conflict' && (
          <Badge tone="conflict" icon="alert">
            Disagrees with the price
          </Badge>
        )}
        {reading.status === 'rejected' && <Badge tone="neutral">Rejected: {REASON[reading.reason ?? ''] ?? 'unknown'}</Badge>}
        {reading.status === 'expired' && <Badge tone="neutral">From an earlier cycle</Badge>}
        {reading.edited_by && (
          <Badge tone="edited" icon="pencil">
            Corrected by {reading.edited_by}
          </Badge>
        )}
        {reading.partial && (
          <Badge tone="warning" icon="alert">
            Card cut off
          </Badge>
        )}
      </div>

      <ReadingFacts reading={reading} highlight={highlight} />

      {reading.warnings.length > 0 && (
        <ul className={styles.warnings}>
          {reading.warnings.map((w) => (
            <li key={w} className={styles.warning}>
              <Icon name="alert" /> {w}
            </li>
          ))}
        </ul>
      )}

      <div className={styles.foot}>
        <span className={styles.hint}>Read wrong? The uploader or an admin can correct it in the upload.</span>
        <Button variant="secondary" size="sm" iconAfter="arrowRight">
          Open upload
        </Button>
      </div>
    </div>
  )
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
              <div className={styles.body}>
                {sources.length > 1 ? (
                  <Tabs.Root defaultValue="0">
                    <Tabs.List className={styles.tabs} aria-label="Sources">
                      {sources.map((s, i) => (
                        <Tabs.Trigger key={i} value={String(i)} className={styles.tab}>
                          {sentence(s.roles)}
                        </Tabs.Trigger>
                      ))}
                    </Tabs.List>
                    {sources.map((s, i) => (
                      <Tabs.Content key={i} value={String(i)} className={styles.tabPanel}>
                        <SourceView source={s} />
                      </Tabs.Content>
                    ))}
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
