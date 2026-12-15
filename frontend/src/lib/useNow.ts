import { useEffect, useState } from 'react'

/** The time, updated every minute: enough for "12 min ago" and countdowns of minutes. `everyMs` sets another pace. */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(id)
  }, [everyMs])
  return now
}
