import type {
  Alliance,
  AllianceCreated,
  AllianceLinks,
  ChunkedUpload,
  City,
  Coverage,
  Item,
  Observation,
  ObservationList,
  ObservationPatch,
  ObservationSummary,
  PriceList,
  Problem,
  Rejection,
  RouteList,
  RouteQuestion,
  UploadedFile,
  UploadFilter,
  UploadResult,
} from './types'

/** An upload as someone knows it who wants to change it. */
export type KnownUpload = Pick<Observation, 'id' | 'version'>

/** What the pages need from the API (/api/v1). Grows with the pages. */
export interface Api {
  getAlliance(): Promise<Alliance>
  /** Replaces both links of the alliance, and returns the new ones. The old ones stop working, also the token of this client. Admins only. */
  rotateLinks(): Promise<AllianceLinks>
  /** Deletes the alliance with everything in it. Admins only. */
  deleteAlliance(): Promise<void>
  listPrices(): Promise<PriceList>
  /** Every city and how many prices it has: those without any first, then by fewest. */
  getCoverage(): Promise<Coverage>
  /** The current prices as a CSV file. */
  getPricesCsv(): Promise<Blob>
  /** The best routes, at most `limit` of them, which may be up to MAX_ROUTES. */
  listRoutes(question: RouteQuestion, limit: number): Promise<RouteList>
  /** The newest uploads of this cycle with a reading of the city and one of the good, not necessarily the same one. */
  listCurrentUploads(city: City, item: Item): Promise<ObservationList>
  /**
   * A page of the alliance's uploads that pass the filter, newest first: the
   * first one, or the one at `cursor`, from an earlier page. `limit`: how many
   * it may have, at most MAX_PAGE; the server's default otherwise.
   */
  listAllianceUploads(filter: UploadFilter, page?: { cursor?: string | null; limit?: number }): Promise<ObservationList>
  /** The uploads with these IDs that pass the filter, in no order. Those the alliance doesn't have are left out. */
  listUploads(ids: string[], filter?: UploadFilter): Promise<ObservationSummary[]>
  getObservation(id: string): Promise<Observation>
  /**
   * Changes an upload and its readings, all or nothing, and returns it as it is now. The token is chosen
   * as in deleteObservation(). Refused when the version of `upload` isn't the newest one: see isOutdated().
   */
  updateObservation(upload: KnownUpload, patch: ObservationPatch, editToken: string | null): Promise<Observation>
  /** Deletes an upload, if its version is the newest one, with the edit token that covers it, or else with the token of the alliance, which must be an admin's. */
  deleteObservation(upload: KnownUpload, editToken: string | null): Promise<void>
  /**
   * Uploads at most 20 files in one request. `onProgress` gets the share sent
   * so far, from 0 to 1. Files that aren't accepted have an `error` in the
   * result, also when none is.
   */
  upload(files: File[], onProgress: (sent: number) => void): Promise<UploadResult>
  /** Starts to upload a file that is too large for one request. Its chunks follow, then the completion. */
  startChunkedUpload(file: File): Promise<ChunkedUpload>
  /** Sends the chunk of a started upload with this number, from 1. `onProgress` as in upload(). */
  sendChunk(uploadId: string, number: number, chunk: Blob, onProgress: (sent: number) => void): Promise<void>
  /**
   * Ends a started upload of `file` once all its chunks were sent. The result is that of upload(). When it got lost, this can be
   * called again: the upload is the same, with a new edit token.
   */
  completeChunkedUpload(uploadId: string, file: File): Promise<UploadResult>
  /** Gives up a started upload with the chunks that were sent. One that was completed, although the answer got lost, is deleted. */
  discardChunkedUpload(uploadId: string): Promise<void>
  /** The address `<img>` loads an observation's `media_url` or `preview_url` from. Only this and frameUrl() put a token in a URL. */
  mediaUrl(path: string): string
  /** The address of the picture of a recording's frame, for `<img>`: also with the token. */
  frameUrl(observationId: string, frameMs: number): string
}

/** An error answer of the API, from its problem+json body. */
export class ApiError extends Error {
  readonly status: number
  /** The problem type, e.g. `/problems/queue-full`; `about:blank` when the answer wasn't problem+json. */
  readonly type: string
  readonly detail: string | null
  /** The fields that failed validation (400 and 422). */
  readonly errors: NonNullable<Problem['errors']>
  /** Seconds to wait before trying again, from `Retry-After`. */
  readonly retryAfter: number | null

  constructor(problem: Problem, retryAfter: number | null) {
    super(problem.detail ?? problem.title)
    this.name = 'ApiError'
    this.status = problem.status
    this.type = problem.type
    this.detail = problem.detail ?? null
    this.errors = problem.errors ?? []
    this.retryAfter = retryAfter
  }

  /** False when something in between answered in the server's place, for example a proxy with a page of its own. */
  get fromServer(): boolean {
    return this.type !== 'about:blank'
  }
}

/** Whether a change or deletion was refused because the upload was changed or finished meanwhile. Nothing was done then. */
export const isOutdated = (error: unknown) => error instanceof ApiError && error.type === '/problems/outdated-version'

async function errorFrom(response: Response): Promise<ApiError> {
  const seconds = Number.parseInt(response.headers.get('Retry-After') ?? '', 10)
  const retryAfter = Number.isNaN(seconds) ? null : seconds
  const isProblem = response.headers.get('Content-Type')?.startsWith('application/problem+json')
  const problem = isProblem ? ((await response.json().catch(() => null)) as Problem | null) : null
  return new ApiError(problem ?? { type: 'about:blank', title: response.statusText || 'Error', status: response.status }, retryAfter)
}

/** The result of an upload of `files`, also when none was accepted: then it comes from the reasons in the error. */
async function uploadResult(files: File[], answer: Promise<Response>): Promise<UploadResult> {
  try {
    return (await (await answer).json()) as UploadResult
  } catch (error) {
    const result = error instanceof ApiError && rejectedFiles(error, files)
    if (result) return result
    throw error
  }
}

/** The result of an upload none of whose files was accepted, from the reasons in its error; null for any other error. */
function rejectedFiles(error: ApiError, files: File[]): UploadResult | null {
  const observations = files.map((file, i): UploadedFile | null => {
    const reason = error.errors.find((e) => e.pointer === `/files/${i}`)?.detail.match(/^(\w+): (.*)$/s)
    return reason ? { file: file.name, error: { type: reason[1] as Rejection['type'], detail: reason[2] } } : null
  })
  return observations.every((o) => o !== null) ? { observations } : null
}

const BASE = '/api/v1'
/** The most IDs one request may ask for. */
const MAX_IDS = 200
/** The most uploads one page may have. */
export const MAX_PAGE = 200
/** The most routes one request may ask for. */
export const MAX_ROUTES = 50

/** Adds what is set to the query of a request. */
function addTo(params: URLSearchParams, query: Record<string, string | number | boolean | null | undefined>) {
  for (const [name, value] of Object.entries(query)) if (value != null) params.set(name, String(value))
}

const addressOf = (path: string) => new URL(`${BASE}${path}`, location.origin)

/** Creates an alliance. The only call without a token: the answer has the first ones. Errors are those of createApi(). */
export async function createAlliance(name: string): Promise<AllianceCreated> {
  const response = await fetch(addressOf('/alliances'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) throw await errorFrom(response)
  return (await response.json()) as AllianceCreated
}

/** A request over XMLHttpRequest: unlike fetch, it tells how much of the body was sent. */
function transmit(method: 'POST' | 'PUT', url: URL, token: string, body: FormData | Blob, onProgress: (sent: number) => void): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, url)
    xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.upload.onprogress = ({ lengthComputable, loaded, total }) => {
      if (lengthComputable && total > 0) onProgress(loaded / total)
    }
    xhr.onload = () => {
      const headers = new Headers()
      for (const name of ['Content-Type', 'Retry-After']) {
        const value = xhr.getResponseHeader(name)
        if (value !== null) headers.set(name, value)
      }
      // A 204 must not have a body, not even an empty one.
      resolve(new Response(xhr.responseText || null, { status: xhr.status, statusText: xhr.statusText, headers }))
    }
    xhr.onerror = xhr.onabort = () => reject(new TypeError('The upload could not be sent.'))
    xhr.send(body)
  })
}

interface ApiListeners {
  /** The server answered 401: the token doesn't work any more. */
  onUnauthorized?: () => void
  /** The server doesn't have this upload any more. */
  onMissing?: (uploadId: string) => void
}

/**
 * The API over `fetch` (uploads: XMLHttpRequest), called with `token`. An error answer rejects with an
 * ApiError; when the server can't be reached, fetch's own error comes through.
 */
export function createApi(token: string, { onUnauthorized, onMissing }: ApiListeners = {}): Api {
  async function checked(response: Response): Promise<Response> {
    if (response.ok) return response
    const error = await errorFrom(response)
    if (error.status === 401 && error.fromServer) onUnauthorized?.()
    throw error
  }
  const send = (path: string, bearer: string, method = 'GET', body?: unknown) =>
    fetch(addressOf(path), {
      method,
      headers: { Authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const request = async (path: string, method?: string) => checked(await send(path, token, method))
  /** A request about one upload. */
  async function requestUpload(
    id: string,
    { method, body, editToken, version }: { method?: string; body?: unknown; editToken?: string | null; version?: number } = {},
  ): Promise<Response> {
    const query = version === undefined ? '' : `?version=${version}`
    const response = await send(`/observations/${encodeURIComponent(id)}${query}`, editToken ?? token, method, body)
    if (response.status === 404) onMissing?.(id)
    // A 401 to an edit token says nothing about the alliance's link.
    if (editToken && !response.ok) throw await errorFrom(response)
    return checked(response)
  }
  const get = async <T>(path: string) => (await (await request(path)).json()) as T
  const withToken = (url: URL) => {
    url.searchParams.set('token', token)
    return url.href
  }

  return {
    getAlliance: () => get<Alliance>('/alliances'),
    rotateLinks: async () => (await (await request('/alliances/links:rotate', 'POST')).json()) as AllianceLinks,
    deleteAlliance: async () => {
      await request('/alliances', 'DELETE')
    },
    listPrices: () => get<PriceList>('/prices'),
    getCoverage: () => get<Coverage>('/coverage'),
    getPricesCsv: async () => (await request('/prices?format=csv')).blob(),
    listRoutes: ({ capacity, legs, stock, from, onBoard }, limit) => {
      const params = new URLSearchParams({ capacity: String(capacity), legs: String(legs), stock, limit: String(limit) })
      if (from) params.set('from', from)
      for (const { item, quantity } of onBoard) params.append('items', `${item}:${quantity}`)
      return get<RouteList>(`/routes?${params}`)
    },
    listCurrentUploads: (city, item) =>
      get<ObservationList>(`/observations?${new URLSearchParams({ city, item, cycle: 'current', limit: '200' })}`),
    listAllianceUploads: (filter, page) => {
      const params = new URLSearchParams()
      addTo(params, { ...filter, ...page })
      return get<ObservationList>(`/observations?${params}`)
    },
    listUploads: async (ids, filter) => {
      const found: ObservationSummary[] = []
      for (let i = 0; i < ids.length; i += MAX_IDS) {
        const params = new URLSearchParams(ids.slice(i, i + MAX_IDS).map((id) => ['id', id]))
        addTo(params, { ...filter, limit: MAX_IDS })
        found.push(...(await get<ObservationList>(`/observations?${params}`)).observations)
      }
      return found
    },
    getObservation: async (id) => (await (await requestUpload(id)).json()) as Observation,
    updateObservation: async ({ id, version }, patch, editToken) =>
      (await (await requestUpload(id, { method: 'PATCH', body: patch, editToken, version })).json()) as Observation,
    deleteObservation: async ({ id, version }, editToken) => {
      await requestUpload(id, { method: 'DELETE', editToken, version })
    },
    upload: async (files, onProgress) => {
      const body = new FormData()
      for (const file of files) body.append('files', file)
      return uploadResult(files, transmit('POST', addressOf('/uploads'), token, body, onProgress).then(checked))
    },
    startChunkedUpload: async ({ name, size }) =>
      (await (await checked(await send('/uploads/chunked', token, 'POST', { file: name, size }))).json()) as ChunkedUpload,
    sendChunk: async (uploadId, number, chunk, onProgress) => {
      const path = `/uploads/chunked/${encodeURIComponent(uploadId)}/chunks/${number}`
      const response = await checked(await transmit('PUT', addressOf(path), token, chunk, onProgress))
      // Any other success, such as a page to log in to a network, isn't the server's: the chunk didn't arrive.
      if (response.status !== 204) throw await errorFrom(response)
    },
    completeChunkedUpload: (uploadId, file) =>
      uploadResult([file], request(`/uploads/chunked/${encodeURIComponent(uploadId)}/complete`, 'POST')),
    discardChunkedUpload: async (uploadId) => {
      await request(`/uploads/chunked/${encodeURIComponent(uploadId)}`, 'DELETE')
    },
    mediaUrl: (path) => withToken(new URL(path, location.origin)),
    frameUrl: (observationId, frameMs) => withToken(addressOf(`/observations/${encodeURIComponent(observationId)}/frames/${frameMs}`)),
  }
}
