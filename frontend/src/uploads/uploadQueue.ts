import { createAllianceApi } from '../access/allianceApi'
import type { TokenStore } from '../access/tokenStore'
import { ApiError, type Api } from '../api/client'
import type { ChunkedUpload, UploadedFile, UploadResult } from '../api/types'
import { askBeforeClosing } from '../lib/askBeforeClosing'
import { MAX_BATCH_BYTES, MAX_FILES, SPLIT_ABOVE_BYTES } from './sizes'

/** Waited after a full queue when the server doesn't say how long. */
const DEFAULT_WAIT_S = 30
/** The pauses before a chunk, or completing, is tried again after an interruption. When the last try fails too, the sending stops. */
const RETRY_PAUSES_S = [2, 5, 15]

/** An upload on the server that is sent in chunks. */
interface SentInChunks extends ChunkedUpload {
  /** How many chunks the server has confirmed. They are sent in their order. */
  confirmed: number
}

export interface UploadRequest {
  id: number
  files: File[]
  /** The share sent so far, from 0 to 1. Null while it waits for the requests before it. */
  sent: number | null
  /**
   * The upload on the server, once a file that is sent in chunks was started. Kept over a hold, so that the sending goes on
   * with the first chunk that wasn't confirmed.
   */
  chunked?: SentInChunks
}

/** Why sending stopped. As far as is known, no file of the first request was accepted, and everything is kept until the user decides. */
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
  /** Gives up the files that a hold keeps, also their unfinished uploads on the server. One that was accepted, although the answer got lost, stays. */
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

/** The share of a request's file that the server has confirmed; null for none. */
const confirmedShare = ({ files, chunked }: UploadRequest) =>
  chunked && chunked.confirmed > 0 ? Math.min((chunked.confirmed * chunked.chunk_size) / files[0]!.size, 1) : null

/** Whether another try may help: the connection broke, the server failed, or something in between answered in its place. */
const isInterruption = (error: unknown) => !(error instanceof ApiError) || error.status >= 500 || !error.fromServer

/** Whether the server doesn't know a chunked upload any more, usually because it has expired. */
const isGone = (error: unknown) => error instanceof ApiError && error.status === 404 && error.fromServer

function holdFor(error: unknown): Hold {
  if (!(error instanceof ApiError)) return { reason: 'unreachable', detail: null, retryAt: 0 }
  const full = error.status === 429 && error.fromServer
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
  function giveUp(uploadId: string) {
    const discard = async () => api().discardChunkedUpload(uploadId)
    // Nothing the user has to know or do.
    givenUp = Promise.all([givenUp, discard().catch(() => {})])
  }

  /** Makes a request, and again after each pause while it is interrupted. */
  async function persistently<T>(request: (api: Api) => Promise<T>): Promise<T> {
    for (const pause of RETRY_PAUSES_S) {
      const current = api()
      try {
        return await request(current)
      } catch (error) {
        if (!isInterruption(error)) throw error
      }
      await new Promise((resolve) => setTimeout(resolve, pause * 1000))
    }
    return request(api())
  }

  async function send(request: UploadRequest): Promise<UploadResult> {
    const { id, files } = request
    if (isLarge(files)) return sendInChunks(request)
    const progress = (sent: number) => update(id, { sent })
    progress(0)
    return api().upload(files, progress)
  }

  /** Sends the chunks of a large file that the server hasn't confirmed yet, and completes the upload. */
  async function sendInChunks(request: UploadRequest): Promise<UploadResult> {
    const { id, files } = request
    const file = files[0]!
    let { chunked } = request
    const keep = (changed: SentInChunks | undefined) => {
      chunked = changed
      update(id, { chunked, sent: confirmedShare({ ...request, chunked }) ?? 0 })
    }
    keep(chunked)
    for (let again = false; ; again = true) {
      try {
        // The number of unfinished ones is limited: those given up must have freed their places.
        if (!chunked) await givenUp
        const upload = chunked ?? { ...(await api().startChunkedUpload(file)), confirmed: 0 }
        keep(upload)
        return await sendRest(upload, file, (sent) => update(id, { sent }), keep)
      } catch (error) {
        if (!isGone(error)) throw error
        keep(undefined)
        // It starts again by itself only once: on a connection too slow for the time an upload has, it would never end.
        if (again) throw error
      }
    }
  }

  /** `keep` gets the upload after each chunk: with one more confirmed, or as it was when the chunk failed. */
  async function sendRest(
    upload: SentInChunks,
    file: File,
    progress: (sent: number) => void,
    keep: (upload: SentInChunks) => void,
  ): Promise<UploadResult> {
    const { id, chunk_size, chunks } = upload
    for (let { confirmed } = upload; confirmed < chunks; confirmed++) {
      const start = confirmed * chunk_size
      const chunk = file.slice(start, start + chunk_size, 'application/octet-stream')
      await persistently(async (api) => {
        try {
          await api.sendChunk(id, confirmed + 1, chunk, (share) => progress((start + share * chunk.size) / file.size))
        } catch (error) {
          keep({ ...upload, confirmed })
          throw error
        }
      })
      keep({ ...upload, confirmed: confirmed + 1 })
    }
    return persistently((api) => api.completeChunkedUpload(id, file))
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
        change({ held: holdFor(error), requests: state.requests.map((r) => ({ ...r, sent: confirmedShare(r) })) })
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
      for (const { chunked } of state.requests) if (chunked) giveUp(chunked.id)
      change({ held: null, requests: [] })
    },
    dismissResults: () => change({ results: [] }),
  }
}
