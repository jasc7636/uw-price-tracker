import type { TokenStore } from '../access/tokenStore'
import type { Api } from '../api/client'
import type { ObservationSummary } from '../api/types'
import { leadOneTab } from './leader'
import { UPLOADS_CHANNEL, type UploadEvent } from './uploadEvents'

const POLL_VISIBLE_MS = 3_000
const POLL_HIDDEN_MS = 15_000

export const isPending = ({ status }: ObservationSummary) => status === 'queued' || status === 'processing'

export interface MyUploadsState {
  /** `error`: none could be loaded yet. It is tried again without the user. */
  status: 'loading' | 'error' | 'done'
  /** Newest first. */
  uploads: ObservationSummary[]
}

export interface MyUploads {
  read(): MyUploadsState
  subscribe(listener: () => void): () => void
  /** Loads all of them again. */
  reload(): void
  /** Keeps them up to date from now on. Returns the function that stops it. */
  start(): () => void
}

/** Newest capture first, as the server lists them. */
export const newestFirst = (a: ObservationSummary, b: ObservationSummary) =>
  Date.parse(b.captured_at) - Date.parse(a.captured_at) || (a.id < b.id ? 1 : -1)

/**
 * The uploads made from this device, as the token store has them. While some
 * are waiting or processing, one tab asks the server about those, and tells
 * the others what it learns. Uploads the server no longer has are removed from
 * the token store.
 */
export function createMyUploads(allianceId: string, api: Api, tokenStore: TokenStore): MyUploads {
  const listeners = new Set<() => void>()
  const known = new Map<string, ObservationSummary>()
  let state: MyUploadsState = { status: 'loading', uploads: [] }
  /** Set between start() and its end. */
  let channel: BroadcastChannel | null = null
  let leading = false
  /** To be asked for with the next request. */
  const wanted = new Set<string>()
  /** Asked for with the request on its way; null when there is none. */
  let asked: string[] | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const ids = () => tokenStore.myUploads(allianceId)

  function publish(status = state.status) {
    const uploads = ids().flatMap((id) => known.get(id) ?? [])
    state = { status, uploads: uploads.sort(newestFirst) }
    listeners.forEach((listener) => listener())
  }

  /** Those that may have news: never loaded, or, for the leading tab, not finished when last seen. */
  const due = () =>
    ids().filter((id) => {
      const upload = known.get(id)
      return !upload || (leading && isPending(upload))
    })

  /** Sends an event to the other tabs, and to this one's own listeners, which have a channel each. */
  const tell = (event: UploadEvent) => channel?.postMessage(event)

  /** Whether it was seen unfinished before, and isn't any more. */
  function justFinished(upload: ObservationSummary) {
    const before = known.get(upload.id)
    return before !== undefined && isPending(before) && !isPending(upload)
  }

  async function load(uploadIds: string[]) {
    const uploads = await api.listUploads(uploadIds)
    const found = new Set(uploads.map((u) => u.id))
    // One that appears after the first load was just uploaded: it may have been read before it was seen waiting.
    const finished =
      uploads.some(justFinished) || (state.status === 'done' && uploads.some((u) => !known.has(u.id) && !isPending(u)))
    for (const upload of uploads) known.set(upload.id, upload)
    tokenStore.removeUploads(uploadIds.filter((id) => !found.has(id)))
    tell({ type: 'uploads-loaded', allianceId, uploads, announced: finished })
    if (finished) tell({ type: 'upload-finished', allianceId })
  }

  /** One request at a time, so that an older answer never replaces a newer one. */
  async function ask(uploadIds: string[]) {
    for (const id of uploadIds) if (!asked?.includes(id)) wanted.add(id)
    if (asked) return
    let failed = false
    while (channel && !failed && wanted.size > 0) {
      asked = [...wanted]
      wanted.clear()
      try {
        await load(asked)
      } catch {
        failed = true
      }
    }
    asked = null
    if (!channel) return
    publish(failed && state.status !== 'done' ? 'error' : 'done')
    schedule()
  }

  function schedule() {
    clearTimeout(timer)
    if (!channel || due().length === 0) return
    // In a tab that doesn't lead, something is due only after a request that failed.
    const soon = leading && document.visibilityState === 'visible'
    timer = setTimeout(() => void ask(due()), soon ? POLL_VISIBLE_MS : POLL_HIDDEN_MS)
  }

  function start() {
    const own = new BroadcastChannel(UPLOADS_CHANNEL)
    channel = own
    own.onmessage = ({ data }: MessageEvent<UploadEvent>) => {
      if (data.type !== 'uploads-loaded' || data.allianceId !== allianceId) return
      // A tab opened since may be the first to see an upload finished, without knowing that it wasn't before.
      const unannounced = !data.announced && data.uploads.some(justFinished)
      for (const upload of data.uploads) known.set(upload.id, upload)
      if (unannounced) tell({ type: 'upload-finished', allianceId })
      publish()
      schedule()
    }
    const unsubscribe = tokenStore.subscribe(() => {
      publish()
      void ask(ids().filter((id) => !known.has(id)))
    })
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void ask(due())
      else schedule()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    void ask(due())
    const stopLeading = leadOneTab(`uw.uploads.${allianceId}`, () => {
      leading = true
      void ask(due())
      return () => {
        leading = false
        schedule()
      }
    })
    return () => {
      channel = null
      clearTimeout(timer)
      stopLeading()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      unsubscribe()
      own.close()
    }
  }

  return {
    read: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    reload: () => void ask(ids()),
    start,
  }
}
