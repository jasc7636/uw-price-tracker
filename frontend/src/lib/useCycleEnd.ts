import { useEffect, useState } from 'react'
import { cycleEnd } from './cycles'
import { RESET_MARGIN_MS, RETRY_MS } from './useCycleData'
import { useNow } from './useNow'

const nextEnd = () => ({ at: cycleEnd(Date.now()) + RESET_MARGIN_MS, again: false })

/**
 * Calls `onEnd` whenever a price cycle has ended by this device's clock, and
 * once more after a while: the clock may be ahead of the server's, or the
 * network not back yet after a sleep. `onEnd` must keep its identity.
 */
export function useCycleEnd(onEnd: () => void) {
  const now = useNow()
  const [next, setNext] = useState(nextEnd)
  // Set again every minute: a timer stands still while the device sleeps.
  useEffect(() => {
    const timer = setTimeout(
      () => {
        setNext(next.again ? nextEnd() : { at: Date.now() + RETRY_MS, again: true })
        onEnd()
      },
      Math.max(next.at - Date.now(), 0),
    )
    return () => clearTimeout(timer)
  }, [next, now, onEnd])
}
