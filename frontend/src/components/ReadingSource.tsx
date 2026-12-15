import { useApi } from '../api/context'
import type { Observation, Reading } from '../api/types'
import { formatDateTime, formatFrameTime, SCREEN_LABEL } from '../lib/format'
import { boxesIn, frameOf, isAddedByHand, readingValues, type ReadingAspect } from '../lib/readings'
import { ButtonLink } from './Button'
import { MediaFrame } from './MediaFrame'
import { ReadingFacts, type ReadingField } from './ReadingFacts'
import styles from './ReadingSource.module.scss'
import { ReadingBadges, ReadingWarnings } from './ReadingState'
import { UploadFile } from './UploadFile'

const FIELDS: Record<ReadingAspect, ReadingField[]> = { price: ['price', 'price_pct'], stock: ['stock'] }

interface ReadingSourceProps {
  observation: Observation
  reading: Reading
  /** Marked in the table, and named on the frame. */
  aspects: ReadingAspect[]
}

/** The image or video frame a reading was taken from, with the reading boxed. */
function Frame({ observation, reading, aspects }: ReadingSourceProps) {
  const api = useApi()
  if (isAddedByHand(reading)) return <p className={styles.noFrame}>This reading was added by hand, so there is no picture of it.</p>
  if (!observation.media_url) return <p className={styles.noFrame}>The file is no longer available.</p>

  const frameMs = frameOf(reading)
  return (
    <MediaFrame
      src={api.mediaUrl(observation.media_url)}
      kind={observation.kind}
      frameMs={frameMs}
      boxes={boxesIn(observation.readings, frameMs)}
      selected={reading.id}
      label={readingValues(reading, aspects)}
    />
  )
}

/** Everything about one reading: its upload, the boxed frame, its status, what the OCR read, and the way to correct it. */
export function ReadingSource({ observation, reading, aspects }: ReadingSourceProps) {
  const frameMs = frameOf(reading)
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
      <ReadingBadges reading={reading} />
      <ReadingFacts reading={reading} highlight={aspects.flatMap((aspect) => FIELDS[aspect])} engines />

      <ReadingWarnings reading={reading} />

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
