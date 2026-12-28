import { createAllianceApi } from '../access/allianceApi'
import type { TokenStore } from '../access/tokenStore'
import { ApiError } from '../api/client'
import type { UploadedFile } from '../api/types'
import { askBeforeClosing } from '../lib/askBeforeClosing'

/** The most files the server takes in one request. */
const MAX_FILES = 20
/** Files added together that have more bytes than this in total are split by size too, not only by number. */
const SPLIT_ABOVE_BYTES = 80_000_000
/** The most bytes in one batch when they are split by size. A larger file is sent alone. */
const MAX_BATCH_BYTES = 50_000_000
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

/** Groups files that were added together into those of each request, in their order. */
function batchesOf(files: File[]): File[][] {
  const total = files.reduce((sum, { size }) => sum + size, 0)
  const maxBytes = total > SPLIT_ABOVE_BYTES ? MAX_BATCH_BYTES : Infinity
  const batches: File[][] = []
  let bytes = 0
  for (const file of files) {
    const batch = batches.at(-1)
    if (batch && batch.length < MAX_FILES && bytes + file.size <= maxBytes) {
      batch.push(file)
      bytes += file.size
    } else {
      batches.push([file])
      bytes = file.size
    }
  }
  return batches
}

function holdFor(error: unknown): Hold {
  if (!(error instanceof ApiError)) return { reason: 'unreachable', detail: null, retryAt: 0 }
  const full = error.status === 429
  const wait = error.retryAfter ?? (full ? DEFAULT_WAIT_S : 0)
  return { reason: full ? 'queue-full' : 'refused', detail: error.detail, retryAt: Date.now() + wait * 1000 }
}

/**
 * Sends files to an alliance, in batches and one request after another, and
 * records the edit tokens. It belongs to no page: it goes on while the
 * user navigates, and closing the tab meanwhile asks first.
 */
export function createUploadQueue(allianceId: string, tokenStore: TokenStore): UploadQueue {
  const listeners = new Set<() => void>()
  let state: UploadQueueState = { requests: [], held: null, results: [] }
  let sending = false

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
    const stopAsking = askBeforeClosing()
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
    stopAsking()
    sending = false
  }

  return {
    read: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    add(files) {
      change({ requests: [...state.requests, ...batchesOf(files).map(requestOf)] })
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
