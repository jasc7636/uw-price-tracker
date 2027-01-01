import type { Ref } from 'react'
import type { Observation, Reading } from '../api/types'
import { boxesIn, frameOf, framesOf, readingTitle, readingValues } from '../lib/readings'
import { FrameStrip } from './FrameStrip'
import { MediaFrame } from './MediaFrame'
import styles from './UploadMedia.module.scss'

interface UploadMediaProps {
  ref: Ref<HTMLElement>
  upload: Observation
  /** The frame of a recording that is shown; null when there is none. */
  frameMs: number | null
  selected: Reading | undefined
  /** A box was tapped. */
  onSelect: (readingId: string) => void
  onChooseFrame: (frameMs: number) => void
}

/**
 * The upload's screenshot, or one frame of its recording with all its frames to
 * choose from. The selected reading is marked if it can be seen there, with
 * the way to its values if they were read on another frame.
 */
export function UploadMedia({ ref, upload, frameMs, selected, onSelect, onChooseFrame }: UploadMediaProps) {
  const frames = framesOf(upload.readings)
  const valuesAt = selected ? frameOf(selected) : null
  return (
    <section ref={ref} className={styles.media} aria-label="Media">
      <MediaFrame
        upload={upload}
        frameMs={frameMs}
        boxes={boxesIn(upload.readings, frameMs)}
        selected={selected?.id ?? null}
        label={selected ? [readingTitle(selected), readingValues(selected)].filter(Boolean).join(' · ') : ''}
        onSelect={onSelect}
        readAt={valuesAt === null ? undefined : { frameMs: valuesAt, onOpen: () => onChooseFrame(valuesAt) }}
      />
      {frames.length > 0 && <FrameStrip frames={frames} shown={frameMs} onChoose={onChooseFrame} />}
    </section>
  )
}
