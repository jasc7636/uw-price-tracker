import type { BBox, Reading } from '../api/types'
import { formatNumber, formatStock } from './format'

export type ReadingField = 'city' | 'item' | 'price' | 'price_pct' | 'stock'

/** The fields of a reading, in the order they are shown. */
export const READING_FIELDS: { key: ReadingField; label: string }[] = [
  { key: 'city', label: 'City' },
  { key: 'item', label: 'Good' },
  { key: 'price', label: 'Price' },
  { key: 'price_pct', label: 'Percent' },
  { key: 'stock', label: 'Stock' },
]

/** What a reading is of. The OCR may have recognised neither. */
export const readingTitle = ({ city, item }: Reading) => `${item?.value ?? 'Unknown good'} in ${city?.value ?? 'an unknown city'}`

/** Only readings added by hand have no place in the media. */
export const isAddedByHand = (reading: Reading) => reading.locations.length === 0

/** Whether someone can say that a reading is right as it is: it disagrees with the price, and nobody has edited it. */
export const canBeConfirmed = ({ status, edited_by }: Reading) => status === 'conflict' && !edited_by

/**
 * When in the recording a reading's values were read: the time of its first
 * place that matches. Null for a screenshot, and for a reading added by hand.
 */
export const frameOf = (reading: Reading) => reading.locations.find((place) => place.matches)?.frame_ms ?? null

/** Where a reading's good is, in the pixels of the screenshot, or of the picture of the frame. */
export interface ReadingBox {
  readingId: string
  title: string
  bbox: BBox
  /** The reading's values were read here. Otherwise its good is only visible here. */
  matches: boolean
}

/** `name` of a place as assistive technology says it, which can't tell dashed from solid. */
export const placeName = (name: string, { matches }: { matches: boolean }) => (matches ? name : `${name}, values from another frame`)

/** The boxes of the readings that have a place in one frame, or in the screenshot (null). */
export const boxesIn = (readings: Reading[], frameMs: number | null): ReadingBox[] =>
  readings.flatMap((r) =>
    r.locations
      .filter((place) => place.frame_ms === frameMs)
      .map((place) => ({ readingId: r.id, title: readingTitle(r), bbox: place.bbox as BBox, matches: place.matches })),
  )

/** The part of a reading the user is looking at. */
export type ReadingAspect = 'price' | 'stock'

/** The values of a reading in one line, as far as they were read. */
export function readingValues({ price, price_pct, stock }: Reading, aspects: ReadingAspect[] = ['price', 'stock']): string {
  const amount = price?.value == null ? null : formatNumber(price.value)
  const pct = price_pct?.value == null ? null : `${price_pct.value}%`
  const values = [
    aspects.includes('price') && (pct && amount ? `${pct} (${amount})` : (pct ?? (amount && `price ${amount}`))),
    aspects.includes('stock') && stock?.value != null && `stock ${formatStock(stock.value)}`,
  ]
  return values.filter(Boolean).join(' · ')
}

export interface FrameCount {
  frameMs: number
  /** How many places readings have in it: at most one each. */
  count: number
}

/** The frames of a recording that readings have a place in, in order. Empty for a screenshot. */
export function framesOf(readings: Reading[]): FrameCount[] {
  const counts = new Map<number, number>()
  for (const { frame_ms } of readings.flatMap((r) => r.locations)) {
    if (frame_ms !== null) counts.set(frame_ms, (counts.get(frame_ms) ?? 0) + 1)
  }
  return [...counts].map(([frameMs, count]) => ({ frameMs, count })).sort((a, b) => a.frameMs - b.frameMs)
}
