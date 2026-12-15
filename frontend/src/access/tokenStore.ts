// The alliances this device has a link of, in local storage. Every read goes
// back to local storage, so a change made in another tab is never overwritten
// with an older state.
import type { Alliance } from '../api/types'

const ALLIANCES_KEY = 'uw.alliances'
const ACTIVE_KEY = 'uw.activeAlliance'

export interface StoredAlliance {
  allianceId: string
  name: string
  role: Alliance['role']
  token: string
  /** The server answered 401 to the token: the link was replaced, or the alliance deleted. */
  invalid: boolean
}

export interface StoredAccess {
  /** Every stored alliance, each once. */
  alliances: StoredAlliance[]
  /** The alliance the app works with, whether or not its link still works. Null only when none is stored. */
  active: StoredAlliance | null
}

export interface TokenStore {
  read(): StoredAccess
  /**
   * Stores the alliance of an opened link, in place of what was stored for it,
   * and makes it active. A member link replaces an admin link only with
   * `downgrade`: otherwise nothing changes, and the admin entry is returned.
   */
  merge(opened: StoredAlliance, options?: { downgrade?: boolean }): StoredAlliance | null
  /** Makes a stored alliance the active one. */
  activate(allianceId: string): void
  /** Marks the alliance with this token invalid. Does nothing when its token was replaced in the meantime. */
  markInvalid(token: string): void
  /** Removes an alliance from the device. If it was active, one whose link works takes over. */
  forget(allianceId: string): void
  /** Calls `listener` after every change, in this tab or another. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void
}

function parse(raw: string | null): StoredAlliance[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

/** The alliance that becomes active when the active one is gone: preferably one whose link works. */
const successor = (alliances: StoredAlliance[]) => alliances.find((a) => !a.invalid) ?? alliances[0] ?? null

export function createTokenStore(): TokenStore {
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach((listener) => listener())

  // The same object until local storage changes, as useSyncExternalStore needs.
  let last: { rawAlliances: string | null; activeId: string | null; access: StoredAccess } | null = null
  function read(): StoredAccess {
    const rawAlliances = localStorage.getItem(ALLIANCES_KEY)
    const activeId = localStorage.getItem(ACTIVE_KEY)
    if (last?.rawAlliances === rawAlliances && last.activeId === activeId) return last.access
    const alliances = parse(rawAlliances)
    const active = alliances.find((a) => a.allianceId === activeId) ?? successor(alliances)
    last = { rawAlliances, activeId, access: { alliances, active } }
    return last.access
  }

  const write = (alliances: StoredAlliance[]) => localStorage.setItem(ALLIANCES_KEY, JSON.stringify(alliances))

  return {
    read,
    merge(opened, { downgrade = false } = {}) {
      const { alliances } = read()
      const stored = alliances.find((a) => a.allianceId === opened.allianceId)
      if (stored?.role === 'admin' && opened.role === 'member' && !downgrade) return stored
      write(stored ? alliances.map((a) => (a === stored ? opened : a)) : [...alliances, opened])
      localStorage.setItem(ACTIVE_KEY, opened.allianceId)
      notify()
      return null
    },
    activate(allianceId) {
      localStorage.setItem(ACTIVE_KEY, allianceId)
      notify()
    },
    markInvalid(token) {
      const { alliances } = read()
      if (!alliances.some((a) => a.token === token && !a.invalid)) return
      write(alliances.map((a) => (a.token === token ? { ...a, invalid: true } : a)))
      notify()
    },
    forget(allianceId) {
      const { alliances, active } = read()
      const rest = alliances.filter((a) => a.allianceId !== allianceId)
      const next = active?.allianceId === allianceId ? successor(rest) : active
      write(rest)
      // Stored, so that a 401 later can't move the app on to yet another alliance.
      if (next) localStorage.setItem(ACTIVE_KEY, next.allianceId)
      else localStorage.removeItem(ACTIVE_KEY)
      notify()
    },
    subscribe(listener) {
      // Fires only for changes made in other tabs. The key is null when all of local storage was cleared.
      const onStorage = ({ key }: StorageEvent) => {
        if (key === null || key === ALLIANCES_KEY || key === ACTIVE_KEY) listener()
      }
      listeners.add(listener)
      window.addEventListener('storage', onStorage)
      return () => {
        listeners.delete(listener)
        window.removeEventListener('storage', onStorage)
      }
    },
  }
}
