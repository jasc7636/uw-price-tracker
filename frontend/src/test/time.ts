import { act } from '@testing-library/react'
import { vi } from 'vitest'

/** Sets the time of the app and the fake backend. It runs on from there; `passSeconds` skips ahead. Undo it with `vi.useRealTimers()`. */
export function startAt(time: string) {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(time)
}

export const passSeconds = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000))
