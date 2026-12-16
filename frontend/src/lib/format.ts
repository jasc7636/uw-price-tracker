const integer = new Intl.NumberFormat('en-US')

export const formatNumber = (n: number) => integer.format(n)

/** A stock in words. Unknown is not the same as none: the good may not be sold in the city. */
export function formatStock(n: number | null | undefined): string {
  if (n == null) return 'stock unknown'
  if (n === 0) return 'Sold out'
  return integer.format(n)
}

export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/** The time of day, to the minute, from which something may be tried again that has to wait for `seconds`, a number rounded up. */
export function formatClockAfter(seconds: number): string {
  const minute = Math.ceil((Date.now() + (seconds - 1) * 1000) / 60_000)
  return formatClock(new Date(minute * 60_000).toISOString())
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

const two = (n: number) => String(n).padStart(2, '0')
const localDate = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`

/** A local date and time for file names: 2026-12-01-1405. */
export const formatFileTime = (at: Date) => `${localDate(at)}-${two(at.getHours())}${two(at.getMinutes())}`

/** A time the way `<input type="datetime-local">` holds it, to the minute: 2026-12-01T14:05. */
export function toLocalInput(iso: string): string {
  const at = new Date(iso)
  return `${localDate(at)}T${two(at.getHours())}:${two(at.getMinutes())}`
}

export function formatAgo(iso: string, now = Date.now()): string {
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours >= 48) return `${Math.floor(hours / 24)} days ago`
  return `${hours} h ${minutes % 60} min ago`
}

export function formatCountdown(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((new Date(iso).getTime() - now) / 60_000))
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** A short wait to the second: 0:29. */
export function formatWait(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function formatFrameTime(ms: number): string {
  const s = ms / 1000
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`
}

export type PriceLevel = 'buy' | 'neutral' | 'sell'

/** Cheap goods (≤ 95 %) are worth buying, expensive ones (≥ 105 %) worth selling.
 * Below 90 % is only a city's one fixed specialty good. */
/** The game keeps prices between 85 % and 110 % of the base price. */
export const PCT_FLOOR = 85
export const PCT_CEIL = 110

export type PctRangeValue = [number, number]
export const FULL_RANGE: PctRangeValue = [PCT_FLOOR, PCT_CEIL]

export const CHEAP_MAX_PCT = 95
export const DEAR_MIN_PCT = 105

export function priceLevel(pct: number): PriceLevel {
  if (pct <= CHEAP_MAX_PCT) return 'buy'
  if (pct >= DEAR_MIN_PCT) return 'sell'
  return 'neutral'
}

export const SCREEN_LABEL: Record<string, string> = {
  purchase: 'Purchase tab',
  sell: 'Sell tab',
  products_info: 'Products Info',
  unknown: 'Unknown screen',
}

/** A weight the way the game shows cargo: 950, 507.6K, 1.2M. */
export function formatWeight(n: number): string {
  const short = (v: number) => v.toFixed(1).replace(/\.0$/, '')
  if (n < 1000) return integer.format(n)
  if (n < 1_000_000) return `${short(n / 1000)}K`
  return `${short(n / 1_000_000)}M`
}
