import { createAllianceApi } from '../access/allianceApi'
import type { TokenStore } from '../access/tokenStore'
import { ApiError } from '../api/client'
import type { UploadedFile } from '../api/types'

/** The most files the server takes in one request. */
const MAX_FILES = 20
/** Waited after a full queue when the server doesn't say how long. */
const DEFAULT_WAIT_S = 30

export interface UploadRequest {
  id: number
  files: File[]
  /** The share sent so far, from 0 to 1. Null while it waits for the requests before it. */
  sent: number | null
}

/** Why sending stopped. Nothing of the first request was stored, and everything is kept until the user decides. */
export interface Hold {
  reason: 'queue-full' | 'unreachable' | 'refused'
  /** The server's own words, if it gave any. */
  detail: string | null
  /** When to try again at the earliest. */
  retryAt: number
}

export interface UploadQueueState {
  /** Not finished yet. Only the first one is being sent. */
  requests: UploadRequest[]
  held: Hold | null
  /** What became of each file sent, until it is dismissed. */
  results: UploadedFile[]
}

export interface UploadQueue {
  read(): UploadQueueState
  subscribe(listener: () => void): () => void
  add(files: File[]): void
  /** Goes on after a hold. */
  retry(): void
  /** Gives up the files that a hold keeps. */
  discard(): void
  dismissResults(): void
}

let lastId = 0
const requestOf = (files: File[]): UploadRequest => ({ id: ++lastId, files, sent: null })

function holdFor(error: unknown): Hold {
  if (!(error instanceof ApiError)) return { reason: 'unreachable', detail: null, retryAt: 0 }
  const full = error.status === 429
  const wait = error.retryAfter ?? (full ? DEFAULT_WAIT_S : 0)
  return { reason: full ? 'queue-full' : 'refused', detail: error.detail, retryAt: Date.now() + wait * 1000 }
}

/**
 * Sends files to an alliance, 20 per request and one request after another,
 * and records the edit tokens. It belongs to no page: it goes on while the
 * user navigates, and closing the tab meanwhile asks first.
 */
export function createUploadQueue(allianceId: string, tokenStore: TokenStore): UploadQueue {
  const listeners = new Set<() => void>()
  let state: UploadQueueState = { requests: [], held: null, results: [] }
  let sending = false
  // Each queue has its own: one shared listener would be gone for all when the first queue is done.
  const askBeforeClosing = (event: BeforeUnloadEvent) => event.preventDefault()

  const change = (changed: Partial<UploadQueueState>) => {
    state = { ...state, ...changed }
    listeners.forEach((listener) => listener())
  }

  function send({ id, files }: UploadRequest) {
    const progress = (sent: number) => change({ requests: state.requests.map((r) => (r.id === id ? { ...r, sent } : r)) })
    progress(0)
    // Read for every request: the link may be replaced while the files are sent.
    const alliance = tokenStore.read().alliances.find((a) => a.allianceId === allianceId)
    if (!alliance) throw new Error('The alliance was forgotten.')
    return createAllianceApi(alliance.token, tokenStore).upload(files, progress)
  }

  async function run() {
    if (sending) return
    sending = true
    window.addEventListener('beforeunload', askBeforeClosing)
    let request: UploadRequest | undefined
    while (!state.held && (request = state.requests[0])) {
      try {
        const result = await send(request)
        tokenStore.recordUpload(allianceId, result)
        change({ requests: state.requests.slice(1), results: [...state.results, ...result.observations] })
      } catch (error) {
        const { files } = request
        if (error instanceof ApiError && error.status === 413) {
          // Too large together: sent in halves, down to a single file that is too large by itself.
          const half = Math.ceil(files.length / 2)
          const rest = state.requests.slice(1)
          if (files.length > 1) change({ requests: [requestOf(files.slice(0, half)), requestOf(files.slice(half)), ...rest] })
          else change({ requests: rest, results: [...state.results, { file: files[0]!.name, error: { type: 'file_too_large' } }] })
          continue
        }
        change({ held: holdFor(error), requests: state.requests.map((r) => ({ ...r, sent: null })) })
      }
    }
    window.removeEventListener('beforeunload', askBeforeClosing)
    sending = false
  }

  return {
    read: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    add(files) {
      const added: UploadRequest[] = []
      for (let i = 0; i < files.length; i += MAX_FILES) added.push(requestOf(files.slice(i, i + MAX_FILES)))
      change({ requests: [...state.requests, ...added] })
      void run()
    },
    retry() {
      change({ held: null })
      void run()
    },
    discard: () => change({ held: null, requests: [] }),
    dismissResults: () => change({ results: [] }),
  }
}
