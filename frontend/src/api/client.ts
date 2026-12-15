import type { Alliance, Observation, PriceList, Problem } from './types'

/** What the pages need from the API (/api/v1). Grows with the pages. */
export interface Api {
  getAlliance(): Promise<Alliance>
  listPrices(): Promise<PriceList>
  getObservation(id: string): Promise<Observation>
  /** The address `<img>` and `<video>` load an observation's `media_url` from. The only place a token is in a URL. */
  mediaUrl(path: string): string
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
}

async function errorFrom(response: Response): Promise<ApiError> {
  const seconds = Number.parseInt(response.headers.get('Retry-After') ?? '', 10)
  const retryAfter = Number.isNaN(seconds) ? null : seconds
  const isProblem = response.headers.get('Content-Type')?.startsWith('application/problem+json')
  const problem = isProblem ? ((await response.json().catch(() => null)) as Problem | null) : null
  return new ApiError(problem ?? { type: 'about:blank', title: response.statusText || 'Error', status: response.status }, retryAfter)
}

const BASE = '/api/v1'

/**
 * The API over `fetch`, called with `token`. An error answer rejects with an
 * ApiError; when the server can't be reached, fetch's own error comes through.
 */
export function createApi(token: string, { onUnauthorized }: { onUnauthorized?: () => void } = {}): Api {
  async function get<T>(path: string): Promise<T> {
    const response = await fetch(new URL(`${BASE}${path}`, location.origin), { headers: { Authorization: `Bearer ${token}` } })
    if (response.status === 401) onUnauthorized?.()
    if (!response.ok) throw await errorFrom(response)
    return (await response.json()) as T
  }

  return {
    getAlliance: () => get<Alliance>('/alliances'),
    listPrices: () => get<PriceList>('/prices'),
    getObservation: (id) => get<Observation>(`/observations/${encodeURIComponent(id)}`),
    mediaUrl: (path) => {
      const url = new URL(path, location.origin)
      url.searchParams.set('token', token)
      return url.href
    },
  }
}
