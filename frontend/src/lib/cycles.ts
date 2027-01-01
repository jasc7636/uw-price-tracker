/**
 * When prices are reset every day, in UTC. The API tells only when the current
 * cycle ends, so this repeats the server's default (PRICE_RESET_TIMES_UTC). It
 * is used for warnings, and for when to ask again: what counts is always the
 * server's answer.
 */
const RESET_HOURS_UTC = [8, 11, 14, 17, 20]
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** The resets on the day of `time`. */
function resetsOfDay(time: number): number[] {
  const midnight = Math.floor(time / DAY_MS) * DAY_MS
  return RESET_HOURS_UTC.map((hour) => midnight + hour * HOUR_MS)
}

/** When the price cycle began that `time` falls in. */
function cycleStart(time: number): number {
  const resets = resetsOfDay(time)
  // The last cycle of a day lasts until the first reset of the next one.
  return resets.findLast((reset) => reset <= time) ?? resets.at(-1)! - DAY_MS
}

/** When the price cycle ends that `time` falls in. */
export function cycleEnd(time: number): number {
  const resets = resetsOfDay(time)
  return resets.find((reset) => reset > time) ?? resets[0]! + DAY_MS
}

export const inSameCycle = (a: number, b: number) => cycleStart(a) === cycleStart(b)
