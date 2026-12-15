/**
 * Runs `lead` in exactly one of the tabs that ask for `name`, and returns the
 * function that gives it up. `lead` returns what stops it. When the leading
 * tab closes, another one takes over. A tab that becomes visible takes over at
 * once: phones suspend the tabs in the background, and a suspended tab would
 * keep the lead without doing anything.
 */
export function leadOneTab(name: string, lead: () => () => void): () => void {
  // Only on https and localhost. Without it, every tab works for itself.
  if (!navigator.locks) return lead()

  /** Gives up the lead, or the place in the line for it. */
  let giveUp = () => {}

  /** Waits for the lead, or takes it from the tab that has it. */
  function compete(steal: boolean) {
    const waiting = new AbortController()
    let stop: (() => void) | null = null
    let release = () => {}
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    let givenUp = false
    giveUp = () => {
      givenUp = true
      stop?.()
      stop = null
      waiting.abort()
      release()
    }
    navigator.locks
      .request(name, steal ? { steal } : { signal: waiting.signal }, () => {
        if (givenUp) return
        stop = lead()
        return released
      })
      .catch(() => {
        // Another tab took the lead. Back into the line, unless this one gave up itself.
        if (givenUp) return
        giveUp()
        compete(false)
      })
  }

  const onVisibilityChange = () => {
    if (document.visibilityState !== 'visible') return
    giveUp()
    compete(true)
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  compete(document.visibilityState === 'visible')

  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    giveUp()
  }
}
