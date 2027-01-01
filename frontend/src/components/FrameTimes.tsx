import type { Reading } from '../api/types'
import { formatFrameTime } from '../lib/format'
import { placeName } from '../lib/readings'
import { Button } from './Button'
import styles from './FrameTimes.module.scss'

export type OpenFrame = (readingId: string, frameMs: number) => void

/**
 * The times in the recording at which a reading's good can be seen, to go
 * there. Those without its values look weaker. Nothing for a reading without frames.
 */
export function FrameTimes({ reading, onOpen }: { reading: Reading; onOpen: OpenFrame }) {
  const times = reading.locations.flatMap((place) => (place.frame_ms === null ? [] : { place, frameMs: place.frame_ms }))
  if (times.length === 0) return null
  return (
    // The card selects its reading by a click or the focus, which could show another frame first.
    <div className={styles.times} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.stopPropagation()}>
      <span>Seen at</span>
      {times.map(({ place, frameMs }) => (
        <Button
          key={frameMs}
          variant={place.matches ? 'secondary' : 'ghost'}
          size="sm"
          aria-label={placeName(`Open the frame at ${formatFrameTime(frameMs)}`, place)}
          onClick={() => onOpen(reading.id, frameMs)}
        >
          {formatFrameTime(frameMs)}
        </Button>
      ))}
    </div>
  )
}
