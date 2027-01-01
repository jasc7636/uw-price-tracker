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
export const isAddedByHand = (reading: Reading) => !reading.location

/** When in the recording a reading was taken; null for a screenshot, and for a reading added by hand. */
export const frameOf = (reading: Reading) => reading.location?.frame_ms ?? null

/** Where a reading is, in the pixels of the screenshot, or of the picture of the frame, it was taken from. */
export interface ReadingBox {
  readingId: string
  title: string
  bbox: BBox
}

/** The boxes of the readings taken from one frame, or from the screenshot (null). */
export const boxesIn = (readings: Reading[], frameMs: number | null): ReadingBox[] =>
  readings.flatMap((r) =>
    r.location?.bbox && frameOf(r) === frameMs ? [{ readingId: r.id, title: readingTitle(r), bbox: r.location.bbox as BBox }] : [],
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

export interface FrameReadings {
  frameMs: number
  readings: Reading[]
}

/** The frames of a recording that readings were taken from, in order. Empty for a screenshot. */
export function framesOf(readings: Reading[]): FrameReadings[] {
  const frames = new Map<number, Reading[]>()
  for (const reading of readings) {
    const frameMs = frameOf(reading)
    if (frameMs !== null) frames.set(frameMs, [...(frames.get(frameMs) ?? []), reading])
  }
  return [...frames].map(([frameMs, inFrame]) => ({ frameMs, readings: inFrame })).sort((a, b) => a.frameMs - b.frameMs)
}
