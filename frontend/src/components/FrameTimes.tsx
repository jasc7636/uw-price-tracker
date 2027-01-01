import type { Reading } from '../api/types'
import { formatFrameTime } from '../lib/format'
import { Button } from './Button'
import styles from './FrameTimes.module.scss'

export type OpenFrame = (readingId: string, frameMs: number) => void

/** The times in the recording at which a reading's good can be seen, to go there. Nothing for a reading without frames. */
export function FrameTimes({ reading, onOpen }: { reading: Reading; onOpen: OpenFrame }) {
  const times = reading.locations.flatMap(({ frame_ms }) => frame_ms ?? [])
  if (times.length === 0) return null
  return (
    // The card selects its reading by a click or the focus, which could show another frame first.
    <div className={styles.times} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.stopPropagation()}>
      <span>Seen at</span>
      {times.map((frameMs) => (
        <Button key={frameMs} size="sm" aria-label={`Open the frame at ${formatFrameTime(frameMs)}`} onClick={() => onOpen(reading.id, frameMs)}>
          {formatFrameTime(frameMs)}
        </Button>
      ))}
    </div>
  )
}
