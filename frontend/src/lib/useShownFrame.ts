import { useCallback, useState } from 'react'
import type { Reading } from '../api/types'
import { frameOf, framesOf } from './readings'

/**
 * The frame of a recording that is shown; null for a screenshot, and when no
 * reading has a frame. Until one is opened, and when the opened one has no
 * readings any more, it is the one where the values of the reading the page was
 * opened with were read, or else the first one. That reading may come later
 * than the page, when the upload is still being read.
 */
export function useShownFrame(readings: Reading[], selectedId: string | null) {
  const [linkedId] = useState(selectedId)
  const [opened, openFrame] = useState<number | null>(null)
  const resolve = useCallback(
    (frameMs: number | null): number | null => {
      const frames = framesOf(readings)
      if (frames.some((frame) => frame.frameMs === frameMs)) return frameMs
      const linked = readings.find((r) => r.id === linkedId)
      return (linked && frameOf(linked)) ?? frames[0]?.frameMs ?? null
    },
    [readings, linkedId],
  )
  /** Goes to where a reading's values were read, unless the frame shown is such a place already. */
  const showReading = useCallback(
    (readingId: string) => {
      const reading = readings.find((r) => r.id === readingId)
      if (!reading) return
      openFrame((before) => {
        const shown = resolve(before)
        return reading.locations.some((place) => place.matches && place.frame_ms === shown) ? shown : (frameOf(reading) ?? shown)
      })
    },
    [readings, resolve],
  )
  return { frameMs: resolve(opened), openFrame, showReading }
}
