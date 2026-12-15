import { useApi } from '../api/context'
import type { BBox, Observation, Reading } from '../api/types'
import { formatDateTime, formatFrameTime, formatNumber, formatStock, SCREEN_LABEL } from '../lib/format'
import { Badge } from './Badge'
import { ButtonLink } from './Button'
import { Icon } from './Icon'
import { MediaFrame } from './MediaFrame'
import { ReadingFacts, type ReadingField } from './ReadingFacts'
import styles from './ReadingSource.module.scss'
import { UploadFile } from './UploadFile'

/** The part of a reading the user is looking at. */
export type ReadingAspect = 'price' | 'stock'

const FIELDS: Record<ReadingAspect, ReadingField[]> = { price: ['price', 'price_pct'], stock: ['stock'] }

interface ReadingSourceProps {
  observation: Observation
  reading: Reading
  /** Marked in the table, and named on the frame. */
  aspects: ReadingAspect[]
}

const REASON: Record<string, string> = {
  city_unmatched: 'city not recognised',
  item_unmatched: 'good not recognised',
  no_price: 'no price read',
  implausible: 'implausible values',
}

function StatusBadges({ reading }: { reading: Reading }) {
  return (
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
  )
}

/** The image or video frame a reading was taken from, with the reading boxed. */
function Frame({ observation, reading, aspects }: ReadingSourceProps) {
  const api = useApi()
  if (!reading.location) return <p className={styles.noFrame}>This reading was added by hand, so there is no picture of it.</p>
  if (!observation.media_url) return <p className={styles.noFrame}>The file is no longer available.</p>

  const frameMs = reading.location.frame_ms ?? null
  const others = observation.readings
    .filter((r) => r.id !== reading.id && r.location && (r.location.frame_ms ?? null) === frameMs)
    .map((r) => r.location!.bbox as BBox)
  const label = [
    aspects.includes('price') && reading.price_pct?.value != null && `${reading.price_pct.value}% (${formatNumber(reading.price?.value ?? 0)})`,
    aspects.includes('stock') && reading.stock?.value != null && `stock ${formatStock(reading.stock.value)}`,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <MediaFrame
      src={api.mediaUrl(observation.media_url)}
      kind={observation.kind}
      frameMs={frameMs}
      focus={reading.location.bbox as BBox}
      others={others}
      label={label}
    />
  )
}

/** Everything about one reading: its upload, the boxed frame, its status, what the OCR read, and the way to correct it. */
export function ReadingSource({ observation, reading, aspects }: ReadingSourceProps) {
  const frameMs = reading.location?.frame_ms ?? null
  return (
    <div className={styles.source}>
      <UploadFile
        upload={observation}
        detail={[
          reading.screen ? SCREEN_LABEL[reading.screen] : 'Added by hand',
          `captured ${formatDateTime(observation.captured_at)}`,
          ...(frameMs != null ? [`frame at ${formatFrameTime(frameMs)}`] : []),
        ].join(' · ')}
      />
      <Frame observation={observation} reading={reading} aspects={aspects} />
      <StatusBadges reading={reading} />
      <ReadingFacts reading={reading} highlight={aspects.flatMap((aspect) => FIELDS[aspect])} />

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
        <ButtonLink
          href={`/uploads/${observation.id}?reading=${encodeURIComponent(reading.id)}`}
          variant="secondary"
          size="sm"
          iconAfter="arrowRight"
        >
          Open upload
        </ButtonLink>
      </div>
    </div>
  )
}
