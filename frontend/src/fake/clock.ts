/**
 * The fake backend's time. It runs with the system time (so `vi.setSystemTime`
 * moves it too) plus an offset that `set` and `advance` change.
 */
export interface Clock {
  now(): Date
  /** Jumps to `at`; time keeps running from there. */
  set(at: Date | string): void
  advance(ms: number): void
}

export function createClock(start?: Date | string): Clock {
  let offset = 0
  const clock: Clock = {
    now: () => new Date(Date.now() + offset),
    set: (at) => {
      offset = new Date(at).getTime() - Date.now()
    },
    advance: (ms) => {
      offset += ms
    },
  }
  if (start !== undefined) clock.set(start)
  return clock
}

/** The server's price resets (PRICE_RESET_TIMES_UTC). The 20:00 cycle lasts until 08:00 the next day. */
const RESETS_UTC = [8, 11, 14, 17, 20]

/** The price cycle `at` falls in: from the last reset up to (not including) the next one. */
export function cycleAt(at: Date): { start: Date; end: Date } {
  const reset = (dayOffset: number, hour: number) =>
    new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + dayOffset, hour))
  const resets = [-1, 0, 1].flatMap((day) => RESETS_UTC.map((hour) => reset(day, hour)))
  const start = resets.findLast((t) => t <= at)!
  const end = resets.find((t) => t > at)!
  return { start, end }
}
