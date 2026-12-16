import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Router, type AroundNavHandler } from 'wouter'
import { ConfirmDialog } from './ConfirmDialog'

interface Guard {
  /** Does something that leaves the page, after a confirm when the page has unsaved changes. */
  leave(proceed: () => void): void
  setUnsaved(unsaved: boolean): void
}

const GuardContext = createContext<Guard | null>(null)

function useGuard(): Guard {
  const guard = useContext(GuardContext)
  if (!guard) throw new Error('LeaveGuard missing')
  return guard
}

/** For what leaves the page without a navigation. Links and navigate() ask by themselves. */
export const useLeave = () => useGuard().leave

/** While `unsaved`, leaving the page or closing the tab asks first. */
export function useUnsavedChanges(unsaved: boolean) {
  const { setUnsaved } = useGuard()
  // A layout effect: when the page goes because the link stopped working, the redirect that follows must not ask.
  useLayoutEffect(() => {
    if (!unsaved) return
    const askBeforeClosing = (event: BeforeUnloadEvent) => event.preventDefault()
    setUnsaved(true)
    window.addEventListener('beforeunload', askBeforeClosing)
    return () => {
      setUnsaved(false)
      window.removeEventListener('beforeunload', askBeforeClosing)
    }
  }, [unsaved, setUnsaved])
}

/** Where an entry is in the tab's history, counted from the first page of the app. Every navigation of the app stores it in the entry. */
const positionOf = (state: unknown) => (state as { position?: number } | null)?.position ?? 0

/** The router of the app. It asks before the user leaves a page that has unsaved changes. */
export function LeaveGuard({ children }: { children: ReactNode }) {
  const unsaved = useRef(false)
  /** What leaves the page, while the user is asked. */
  const [asking, setAsking] = useState<{ proceed: () => void } | null>(null)

  const leave = useCallback((proceed: () => void) => {
    if (unsaved.current) setAsking({ proceed })
    else proceed()
  }, [])
  const guard = useMemo(
    () => ({
      leave,
      setUnsaved: (value: boolean) => {
        unsaved.current = value
      },
    }),
    [leave],
  )

  const aroundNav = useCallback<AroundNavHandler>(
    (navigate, to, options) => {
      const go = () => {
        const position = positionOf(history.state) + (options?.replace ? 0 : 1)
        navigate(to, { ...options, state: { ...options?.state, position } })
      }
      // Only the query changes: this is no other page.
      if (new URL(to, location.href).pathname === location.pathname) go()
      else leave(go)
    },
    [leave],
  )

  // Back and Forward have happened when the page is told. They are undone before the router sees them, and done again after a "Leave".
  // A layout effect, so that this listener comes before the router's: on the window, browsers call them in the order they were added, also capturing ones.
  useLayoutEffect(() => {
    let here = { pathname: location.pathname, position: positionOf(history.state) }
    let undone: number | null = null
    const onPopState = (event: PopStateEvent) => {
      if (undone !== null) {
        const steps = undone
        undone = null
        event.stopImmediatePropagation()
        setAsking({ proceed: () => history.go(steps) })
        return
      }
      if (!unsaved.current || location.pathname === here.pathname) return
      event.stopImmediatePropagation()
      undone = positionOf(event.state) - here.position || -1
      history.go(-undone)
    }
    const onNavigation = () => {
      here = { pathname: location.pathname, position: positionOf(history.state) }
    }
    window.addEventListener('popstate', onPopState)
    for (const type of ['popstate', 'pushState', 'replaceState']) window.addEventListener(type, onNavigation)
    return () => {
      window.removeEventListener('popstate', onPopState)
      for (const type of ['popstate', 'pushState', 'replaceState']) window.removeEventListener(type, onNavigation)
    }
  }, [])

  return (
    <GuardContext.Provider value={guard}>
      <Router aroundNav={aroundNav}>{children}</Router>
      {asking && (
        <ConfirmDialog
          title="Leave without saving?"
          confirmLabel="Leave"
          cancelLabel="Stay"
          danger
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            unsaved.current = false
            setAsking(null)
            asking.proceed()
          }}
        >
          Your changes on this page are not saved yet. They will be lost.
        </ConfirmDialog>
      )}
    </GuardContext.Provider>
  )
}
