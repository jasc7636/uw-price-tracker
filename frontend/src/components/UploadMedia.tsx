import type { Ref } from 'react'
import { useApi } from '../api/context'
import type { Observation, Reading } from '../api/types'
import { boxesIn, frameOf, framesOf, readingTitle, readingValues } from '../lib/readings'
import { FrameStrip } from './FrameStrip'
import { MediaFrame } from './MediaFrame'
import styles from './UploadMedia.module.scss'

interface UploadMediaProps {
  ref: Ref<HTMLElement>
  upload: Observation
  selected: Reading | undefined
  /** A box was tapped. */
  onSelect: (readingId: string) => void
  /** A frame was chosen; `readingId` is its first reading. */
  onChooseFrame: (readingId: string) => void
}

/**
 * The upload's screenshot, or the frame of its recording the selected reading
 * was taken from, with that reading boxed. Without one, it is the first frame
 * with readings.
 */
export function UploadMedia({ ref, upload, selected, onSelect, onChooseFrame }: UploadMediaProps) {
  const api = useApi()
  const frames = framesOf(upload.readings)
  const shown = (selected && frameOf(selected)) ?? frames[0]?.frameMs ?? null
  return (
    <section ref={ref} className={styles.media} aria-label="Media">
      {upload.media_url ? (
        <MediaFrame
          src={api.mediaUrl(upload.media_url)}
          kind={upload.kind}
          frameMs={shown}
          boxes={boxesIn(upload.readings, shown)}
          selected={selected?.id ?? null}
          label={selected ? [readingTitle(selected), readingValues(selected)].filter(Boolean).join(' · ') : ''}
          onSelect={onSelect}
        />
      ) : (
        <p className={styles.missing}>The file is no longer available.</p>
      )}
      {frames.length > 0 && <FrameStrip frames={frames} shown={shown} onChoose={onChooseFrame} />}
    </section>
  )
}
