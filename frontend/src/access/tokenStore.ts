// The alliances this device has a link of, and the uploads made from it with
// their edit tokens, in local storage. Every read goes back to local storage,
// so a change made in another tab is never overwritten with an older state.
import type { Alliance, UploadResult } from '../api/types'

const ALLIANCES_KEY = 'uw.alliances'
const ACTIVE_KEY = 'uw.activeAlliance'
const EDIT_TOKENS_KEY = 'uw.editTokens'

export interface StoredAlliance {
  allianceId: string
  name: string
  role: Alliance['role']
  token: string
  /** The server answered 401 to the token: the link was replaced, or the alliance deleted. */
  invalid: boolean
}

/** What one upload request created. */
interface EditTokenEntry {
  allianceId: string
  /** Null when the request brought only files the alliance had already. */
  token: string | null
  /** The request's uploads; the token covers the editable ones. An upload is in one entry only. */
  observations: { id: string; editable: boolean }[]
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
   * and makes it active, unless `activate` is false. A member link replaces an admin link only with
   * `downgrade`: otherwise nothing changes, and the admin entry is returned.
   */
  merge(opened: StoredAlliance, options?: { downgrade?: boolean; activate?: boolean }): StoredAlliance | null
  /** Makes a stored alliance the active one. */
  activate(allianceId: string): void
  /** Marks the alliance with this token invalid. Does nothing when its token was replaced in the meantime. */
  markInvalid(token: string): void
  /** Removes an alliance and its edit tokens from the device. If it was active, one whose link works takes over. */
  forget(allianceId: string): void
  /** Remembers the uploads of a request and the edit token that covers them. Does nothing once the alliance was forgotten. */
  recordUpload(allianceId: string, result: UploadResult): void
  /** The IDs of the alliance's uploads made from this device. */
  myUploads(allianceId: string): string[]
  /** The IDs of those among them that this device has an edit token for. */
  editableUploads(allianceId: string): string[]
  /** The edit token of every upload this device has one for, by the upload's ID. The same map until that changes. */
  editTokens(): ReadonlyMap<string, string>
  /** Drops uploads that no longer exist, and the edit tokens that cover no other one. */
  removeUploads(uploadIds: string[]): void
  /** Calls `listener` after every change, in this tab or another. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void
}

function parse<T>(raw: string | null): T[] {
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
    const alliances = parse<StoredAlliance>(rawAlliances)
    const active = alliances.find((a) => a.allianceId === activeId) ?? successor(alliances)
    last = { rawAlliances, activeId, access: { alliances, active } }
    return last.access
  }

  const write = (alliances: StoredAlliance[]) => localStorage.setItem(ALLIANCES_KEY, JSON.stringify(alliances))

  const readEditTokens = () => parse<EditTokenEntry>(localStorage.getItem(EDIT_TOKENS_KEY))
  let lastEditTokens: { raw: string | null; tokens: ReadonlyMap<string, string> } | null = null
  function editTokens() {
    const raw = localStorage.getItem(EDIT_TOKENS_KEY)
    if (lastEditTokens?.raw === raw) return lastEditTokens.tokens
    const covered = readEditTokens().flatMap(({ token, observations }) =>
      token === null ? [] : observations.filter((o) => o.editable).map((o): [string, string] => [o.id, token]),
    )
    lastEditTokens = { raw, tokens: new Map(covered) }
    return lastEditTokens.tokens
  }
  const writeEditTokens = (entries: EditTokenEntry[]) => localStorage.setItem(EDIT_TOKENS_KEY, JSON.stringify(entries))

  const myUploads = (allianceId: string) =>
    readEditTokens().flatMap((e) => (e.allianceId === allianceId ? e.observations.map((o) => o.id) : []))

  return {
    read,
    merge(opened, { downgrade = false, activate = true } = {}) {
      const { alliances } = read()
      const stored = alliances.find((a) => a.allianceId === opened.allianceId)
      if (stored?.role === 'admin' && opened.role === 'member' && !downgrade) return stored
      write(stored ? alliances.map((a) => (a === stored ? opened : a)) : [...alliances, opened])
      if (activate) localStorage.setItem(ACTIVE_KEY, opened.allianceId)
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
      writeEditTokens(readEditTokens().filter((e) => e.allianceId !== allianceId))
      // Stored, so that a 401 later can't move the app on to yet another alliance.
      if (next) localStorage.setItem(ACTIVE_KEY, next.allianceId)
      else localStorage.removeItem(ACTIVE_KEY)
      notify()
    },
    recordUpload(allianceId, { edit_token, observations }) {
      if (!read().alliances.some((a) => a.allianceId === allianceId)) return
      const entries = readEditTokens()
      // A file uploaded again stays with the edit token of its first upload.
      const known = new Set(entries.flatMap((e) => e.observations.map((o) => o.id)))
      const added: EditTokenEntry['observations'] = []
      for (const { id, editable = false } of observations) {
        if (!id || known.has(id)) continue
        known.add(id)
        added.push({ id, editable })
      }
      if (added.length === 0) return
      writeEditTokens([...entries, { allianceId, token: edit_token ?? null, observations: added }])
      notify()
    },
    myUploads,
    editableUploads(allianceId) {
      const tokens = editTokens()
      return myUploads(allianceId).filter((id) => tokens.has(id))
    },
    editTokens,
    removeUploads(uploadIds) {
      const entries = readEditTokens()
      const gone = new Set(uploadIds)
      if (!entries.some((e) => e.observations.some((o) => gone.has(o.id)))) return
      const left = entries.map((e) => ({ ...e, observations: e.observations.filter((o) => !gone.has(o.id)) }))
      writeEditTokens(left.filter((e) => e.observations.length > 0))
      notify()
    },
    subscribe(listener) {
      // Fires only for changes made in other tabs. The key is null when all of local storage was cleared.
      const onStorage = ({ key }: StorageEvent) => {
        if (key === null || [ALLIANCES_KEY, ACTIVE_KEY, EDIT_TOKENS_KEY].includes(key)) listener()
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
