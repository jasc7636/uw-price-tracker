import { createAllianceApi } from '../access/allianceApi'
import type { TokenStore } from '../access/tokenStore'
import { ApiError } from '../api/client'
import type { UploadedFile } from '../api/types'
import { askBeforeClosing } from '../lib/askBeforeClosing'
import { MAX_BATCH_BYTES, MAX_FILES, SPLIT_ABOVE_BYTES } from './sizes'

/** Waited after a full queue when the server doesn't say how long. */
const DEFAULT_WAIT_S = 30

export interface UploadRequest {
  id: number
  files: File[]
  /** The share sent so far, from 0 to 1. Null while it waits for the requests before it. */
  sent: number | null
  /** The unfinished upload on the server, when the file is sent in chunks. */
  chunkedUpload?: string
  /** That upload has all of the file already: only completing it is left. Kept over a hold when the queue was full. */
  arrived?: boolean
}

/** Why sending stopped. No file of the first request was accepted, and everything is kept until the user decides. */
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
  /** Gives up the files that a hold keeps, also what the server has of them. */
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

const isLarge = (files: File[]) => files.length === 1 && files[0]!.size > SPLIT_ABOVE_BYTES

/**
 * Whether the files are too large, together or by themselves. The server never
 * says so about a chunk: then it is something in between that has a lower limit.
 */
const isTooLarge = (error: ApiError, files: File[]) =>
  error.status === 413 && (!isLarge(files) || error.type === '/problems/payload-too-large')

function holdFor(error: unknown): Hold {
  if (!(error instanceof ApiError)) return { reason: 'unreachable', detail: null, retryAt: 0 }
  const full = error.status === 429
  const wait = error.retryAfter ?? (full ? DEFAULT_WAIT_S : 0)
  return { reason: full ? 'queue-full' : 'refused', detail: error.detail, retryAt: Date.now() + wait * 1000 }
}

/**
 * Sends files to an alliance, in batches or a large one in chunks, one request
 * after another, and records the edit tokens. It belongs to no page: it goes on while the
 * user navigates, and closing the tab meanwhile asks first.
 */
export function createUploadQueue(allianceId: string, tokenStore: TokenStore): UploadQueue {
  const listeners = new Set<() => void>()
  let state: UploadQueueState = { requests: [], held: null, results: [] }
  let sending = false
  /** Done once the server has answered every request to give up an unfinished upload. */
  let givenUp: Promise<unknown> = Promise.resolve()

  const change = (changed: Partial<UploadQueueState>) => {
    state = { ...state, ...changed }
    listeners.forEach((listener) => listener())
  }

  /** The API. Asked for before every request: the link may be replaced while the files are sent. */
  function api() {
    const alliance = tokenStore.read().alliances.find((a) => a.allianceId === allianceId)
    if (!alliance) throw new Error('The alliance was forgotten.')
    return createAllianceApi(alliance.token, tokenStore)
  }

  const update = (id: number, changed: Partial<UploadRequest>) =>
    change({ requests: state.requests.map((r) => (r.id === id ? { ...r, ...changed } : r)) })

  /** Gives up an unfinished upload on the server. When that fails, it expires there. */
  function giveUp(chunkedUpload: string) {
    const discard = async () => api().discardChunkedUpload(chunkedUpload)
    // Nothing the user has to know or do.
    givenUp = Promise.all([givenUp, discard().catch(() => {})])
  }

  async function send({ id, files, chunkedUpload, arrived }: UploadRequest) {
    const progress = (sent: number) => update(id, { sent })
    if (!arrived) progress(0)
    if (!isLarge(files)) return api().upload(files, progress)
    const file = files[0]!
    if (chunkedUpload && arrived) return api().completeChunkedUpload(chunkedUpload, file)
    // It is sent from the beginning.
    if (chunkedUpload) giveUp(chunkedUpload)
    // Their number is limited: those given up must have freed their places.
    await givenUp
    const uploadId = await sendChunks(file, progress, (started) => update(id, { chunkedUpload: started }))
    update(id, { sent: 1, arrived: true })
    return api().completeChunkedUpload(uploadId, file)
  }

  /** Sends all of a file in chunks, and returns the ID of the upload, which is still to be completed. `onStart` gets it before the first chunk. */
  async function sendChunks(file: File, progress: (sent: number) => void, onStart: (id: string) => void): Promise<string> {
    const { id, chunk_size, chunks } = await api().startChunkedUpload(file)
    onStart(id)
    for (let i = 0; i < chunks; i++) {
      const start = i * chunk_size
      const chunk = file.slice(start, start + chunk_size, 'application/octet-stream')
      const report = (share: number) => progress((start + share * chunk.size) / file.size)
      await api().sendChunk(id, i + 1, chunk, report)
      report(1)
    }
    return id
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
        if (error instanceof ApiError && isTooLarge(error, files)) {
          // Too large together: sent in halves, down to a single file that is too large by itself.
          const half = Math.ceil(files.length / 2)
          const rest = state.requests.slice(1)
          if (files.length > 1) change({ requests: [requestOf(files.slice(0, half)), requestOf(files.slice(half)), ...rest] })
          else change({ requests: rest, results: [...state.results, { file: files[0]!.name, error: { type: 'file_too_large' } }] })
          continue
        }
        const held = holdFor(error)
        // Only with a full queue does the server surely keep the chunks. Otherwise the file is sent again.
        const requests = state.requests.map((r) => {
          const arrived = held.reason === 'queue-full' && r.arrived
          return { ...r, sent: arrived ? 1 : null, arrived }
        })
        change({ held, requests })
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
    discard() {
      for (const { chunkedUpload } of state.requests) if (chunkedUpload) giveUp(chunkedUpload)
      change({ held: null, requests: [] })
    },
    dismissResults: () => change({ results: [] }),
  }
}
