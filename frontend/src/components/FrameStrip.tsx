import { useEffect, useRef } from 'react'
import { formatFrameTime } from '../lib/format'
import type { FrameCount } from '../lib/readings'
import styles from './FrameStrip.module.scss'

/** The frames of a recording that readings have a place in, with how many each has. */
export function FrameStrip({
  frames,
  shown,
  onChoose,
}: {
  frames: FrameCount[]
  shown: number | null
  onChoose: (frameMs: number) => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    // Not scrollIntoView(): that could scroll the page too.
    if (!strip.current || !current.current) return
    const { offsetLeft, offsetWidth } = current.current
    strip.current.scrollLeft = offsetLeft + offsetWidth / 2 - strip.current.clientWidth / 2
  }, [shown])
  return (
    <div ref={strip} className={styles.strip} role="group" aria-label="Frames">
      {frames.map(({ frameMs, count }) => (
        <button
          key={frameMs}
          ref={frameMs === shown ? current : undefined}
          type="button"
          className={styles.frame}
          aria-current={frameMs === shown}
          onClick={() => onChoose(frameMs)}
        >
          <span className={styles.time}>{formatFrameTime(frameMs)}</span>{' '}
          <span className={styles.count}>
            {count} {count === 1 ? 'reading' : 'readings'}
          </span>
        </button>
      ))}
    </div>
  )
}
