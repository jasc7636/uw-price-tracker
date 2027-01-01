// A fake of the API (/api/v1) for tests and `npm run dev:mock`. MSW request
// handlers answer from in-memory state, following api/openapi.yaml: tokens
// and roles, problem+json errors, cycles and consensus. It starts with the
// endpoints the pages use so far; later work extends it.
import { http, HttpResponse, type HttpHandler } from 'msw'
import rules from '../../../rules/rules.json'
import type { Coverage, ObservationList, PriceList, Problem, RouteList } from '../api/types'
import { createAlliance, deleteAlliance, rotateLinks } from './alliances'
import { completeChunkedUpload, discardChunkedUpload, receiveChunk, startChunkedUpload } from './chunkedUploads'
import { createClock, cycleAt, type Clock } from './clock'
import { editObservation } from './edits'
import { findRoutes } from './routes'
import { seed } from './seed'
import {
  API,
  allianceView,
  consensus,
  coverageOf,
  listAfter,
  listObservations,
  observationView,
  pricesCsv,
  readCursor,
  summaryView,
  writeCursor,
  type Principal,
  type Role,
  type State,
  type StoredObservation,
} from './state'
import { deleteObservation, receiveUpload, workQueue } from './uploads'

export interface FakeBackendOptions {
  /** The backend's time. Defaults to the system time. */
  clock?: Clock
  /** The bytes of a seeded media file. Defaults to an empty file. */
  loadMedia?: (file: string) => Promise<ArrayBuffer>
  /** The bytes of the picture of a frame, by its time. All recordings have those of the seeded one. Defaults to an empty file. */
  loadFrame?: (frameMs: number) => Promise<ArrayBuffer>
}

export interface FakeBackend {
  clock: Clock
  /** The in-memory state the handlers answer from; tests may change it. */
  state: State
  handlers: HttpHandler[]
}

function problem(status: number, type: string, detail?: string, init?: { headers?: Record<string, string>; errors?: Problem['errors'] }) {
  const body: Problem = { type: `/problems/${type}`, title: STATUS_TEXT[status] ?? 'Error', status }
  if (detail) body.detail = detail
  if (init?.errors) body.errors = init.errors
  return HttpResponse.json(body, {
    status,
    headers: { 'Content-Type': 'application/problem+json', ...init?.headers },
  })
}

/** Why a request was refused, as the modules behind the handlers tell it. */
const refusal = (why: { status: number; type: string; detail: string; errors?: Problem['errors']; retryAfter?: number }) =>
  problem(why.status, why.type, why.detail, {
    errors: why.errors,
    headers: why.retryAfter === undefined ? undefined : { 'Retry-After': String(why.retryAfter) },
  })

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  416: 'Range Not Satisfiable',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
}

/** The whole file, or the one byte range asked for (`bytes=a-b`, `bytes=a-`, `bytes=-n`). */
function mediaResponse(file: ArrayBuffer, contentType: string, range: string | null) {
  const size = file.byteLength
  const match = range?.match(/^bytes=(\d*)-(\d*)$/)
  if (!match || (!match[1] && !match[2])) {
    return new HttpResponse(file, { headers: { 'Content-Type': contentType, 'Accept-Ranges': 'bytes' } })
  }
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (start >= size || start > end) {
    return problem(416, 'range-not-satisfiable', undefined, { headers: { 'Content-Range': `bytes */${size}` } })
  }
  return new HttpResponse(file.slice(start, end + 1), {
    status: 206,
    headers: { 'Content-Type': contentType, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${size}` },
  })
}

/** The values a query parameter may have, where they are limited. */
const QUERY_VALUES: Record<string, string[]> = {
  city: rules.cities,
  item: rules.items.map((i) => i.name),
  format: ['json', 'csv'],
  cycle: ['current', 'all'],
  status: ['queued', 'processing', 'done', 'failed'],
  needs_review: ['true', 'false'],
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

/** A 400 when a query parameter has a value the contract doesn't know. */
function badQuery(params: URLSearchParams): Response | null {
  for (const [name, values] of Object.entries(QUERY_VALUES)) {
    const value = params.get(name)
    if (value != null && !values.includes(value)) return problem(400, 'bad-request', `Unknown ${name} "${value}".`)
  }
  return null
}

const unauthorized = () =>
  problem(401, 'unauthorized', 'The token is missing, unknown or no longer valid.', {
    headers: { 'WWW-Authenticate': 'Bearer realm="api"' },
  })

const noBytes = async () => new ArrayBuffer(0)

export function createFakeBackend({ clock = createClock(), loadMedia = noBytes, loadFrame = noBytes }: FakeBackendOptions = {}): FakeBackend {
  const state = seed(clock.now())

  /** The caller, from the bearer header or ?token=, if its role may make this call; else the error response. */
  function authorize(request: Request, roles: Role[]): Principal | Response {
    const tokens: string[] = []
    const [scheme, value] = (request.headers.get('Authorization') ?? '').split(' ')
    if (scheme?.toLowerCase() === 'bearer' && value?.trim()) tokens.push(value.trim())
    tokens.push(...new URL(request.url).searchParams.getAll('token').filter(Boolean))
    if (tokens.length === 0) return unauthorized()
    if (tokens.some((t) => t !== tokens[0])) return problem(400, 'bad-request', 'The bearer token and the token parameter differ.')
    const principal = state.tokens.get(tokens[0]!)
    if (!principal) return unauthorized()
    if (!roles.includes(principal.role)) return problem(403, 'forbidden', `A ${principal.role} token doesn't allow this operation.`)
    return principal
  }

  type Params = Record<string, string | readonly string[] | undefined>
  type Resolver = (call: { request: Request; params: Params; principal: Principal }) => Response | Promise<Response>

  /** A resolver for callers whose token has one of `roles`; any other caller gets authorize()'s error. */
  const allow =
    (roles: Role[], resolve: Resolver) =>
    ({ request, params }: { request: Request; params: Params }) => {
      workQueue(state, clock.now())
      const principal = authorize(request, roles)
      return principal instanceof Response ? principal : resolve({ request, params, principal })
    }
  const readers: Role[] = ['member', 'admin']

  const findObservation = (principal: Principal, id: Params[string]) =>
    state.observations.find((o) => o.id === id && o.allianceId === principal.allianceId)

  /** The observation, if the caller may change it and knows its newest version; else the error response. */
  function findEditable(principal: Principal, id: Params[string], request: Request): StoredObservation | Response {
    const obs = findObservation(principal, id)
    if (!obs) return problem(404, 'not-found', 'The alliance has no such observation.')
    if (principal.role === 'edit' && !principal.covers?.includes(obs.id)) {
      return problem(403, 'forbidden', 'This edit token covers only the observations of the upload it came with.')
    }
    const version = new URL(request.url).searchParams.get('version')
    if (!version || !/^-?\d+$/.test(version)) return problem(400, 'bad-request', 'The parameter version must be a whole number.')
    if (Number(version) !== obs.version) {
      return problem(409, 'outdated-version', 'The observation was changed or finished meanwhile; nothing was done. Load it again.')
    }
    return obs
  }

  const handlers: HttpHandler[] = [
    // Needs no token.
    http.post(`${API}/alliances`, async ({ request }) => {
      const body: unknown = await request.json().catch(() => null)
      const answer = createAlliance(state, body, new URL(request.url).origin, clock.now())
      if (answer.status === 201) return HttpResponse.json(answer.alliance, { status: 201 })
      return refusal(answer)
    }),

    http.get(
      `${API}/alliances`,
      allow(readers, ({ request, principal }) =>
        HttpResponse.json(allianceView(state, principal, new URL(request.url).origin, clock.now())),
      ),
    ),

    http.delete(
      `${API}/alliances`,
      allow(['admin'], ({ principal }) => {
        deleteAlliance(state, principal.allianceId)
        return new HttpResponse(null, { status: 204 })
      }),
    ),

    http.post(
      // Escaped: `:rotate` would be a parameter.
      `${API}/alliances/links\\:rotate`,
      allow(['admin'], ({ request, principal }) => HttpResponse.json(rotateLinks(state, principal.allianceId, new URL(request.url).origin))),
    ),

    http.get(
      `${API}/prices`,
      allow(readers, ({ request, principal }) => {
        const now = clock.now()
        const params = new URL(request.url).searchParams
        const refused = badQuery(params)
        if (refused) return refused
        const city = params.get('city')
        const item = params.get('item')
        const prices = consensus(state, principal.allianceId, now).prices.filter(
          (p) => (!city || p.city === city) && (!item || p.item === item),
        )
        if (params.get('format') === 'csv') return new HttpResponse(pricesCsv(prices), { headers: { 'Content-Type': 'text/csv' } })
        const body: PriceList = { valid_until: cycleAt(now).end.toISOString(), prices }
        return HttpResponse.json(body)
      }),
    ),

    http.get(
      `${API}/coverage`,
      allow(readers, ({ principal }) => {
        const now = clock.now()
        const body: Coverage = { valid_until: cycleAt(now).end.toISOString(), ...coverageOf(state, principal.allianceId, now) }
        return HttpResponse.json(body)
      }),
    ),

    http.get(
      `${API}/routes`,
      allow(readers, ({ request, principal }) => {
        const now = clock.now()
        const { prices } = consensus(state, principal.allianceId, now)
        const answer = findRoutes(prices, new URL(request.url).searchParams)
        if (answer.status !== 200) return problem(answer.status, answer.type, answer.detail)
        const body: RouteList = { valid_until: cycleAt(now).end.toISOString(), searched_legs: answer.searchedLegs, routes: answer.routes }
        return HttpResponse.json(body)
      }),
    ),

    http.get(
      `${API}/observations`,
      allow(readers, ({ request, principal }) => {
        const now = clock.now()
        const params = new URL(request.url).searchParams
        const refused = badQuery(params)
        if (refused) return refused
        const limit = Number(params.get('limit') ?? 50)
        if (!Number.isInteger(limit) || limit < 1 || limit > 200) return problem(400, 'bad-request', 'limit must be between 1 and 200.')
        const ids = params.getAll('id')
        if (ids.length > 200 || ids.some((id) => !ULID.test(id))) return problem(400, 'bad-request', 'id must be up to 200 observation IDs.')
        const cursorText = params.get('cursor')
        const cursor = cursorText == null ? null : readCursor(cursorText)
        if (cursorText != null && !cursor) return problem(400, 'bad-request', 'The cursor is invalid; use a next_cursor from an earlier page.')
        const review = params.get('needs_review')
        const filter = {
          ids,
          city: params.get('city'),
          item: params.get('item'),
          status: params.get('status'),
          currentCycle: params.get('cycle') === 'current',
          needsReview: review == null ? null : review === 'true',
        }
        const rest = listAfter(listObservations(state, principal.allianceId, filter, now), cursor)
        const page = rest.slice(0, limit)
        const body: ObservationList = {
          observations: page.map((o) => summaryView(state, o, now)),
          next_cursor: rest.length > limit ? writeCursor(page.at(-1)!) : null,
        }
        return HttpResponse.json(body)
      }),
    ),

    http.get(
      `${API}/observations/:oid`,
      allow(readers, ({ params, principal }) => {
        const obs = findObservation(principal, params.oid)
        if (!obs) return problem(404, 'not-found', 'The alliance has no such observation.')
        return HttpResponse.json(observationView(state, obs, clock.now()))
      }),
    ),

    http.patch(
      `${API}/observations/:oid`,
      allow(['admin', 'edit'], async ({ request, params, principal }) => {
        const obs = findEditable(principal, params.oid, request)
        if (obs instanceof Response) return obs
        const body: unknown = await request.json().catch(() => null)
        const answer = editObservation(obs, body, principal.role === 'edit' ? 'uploader' : 'admin', clock.now())
        if (answer.status === 200) return HttpResponse.json(observationView(state, obs, clock.now()))
        return problem(answer.status, answer.type, answer.detail, { errors: 'errors' in answer ? answer.errors : undefined })
      }),
    ),

    http.delete(
      `${API}/observations/:oid`,
      allow(['admin', 'edit'], ({ request, params, principal }) => {
        const obs = findEditable(principal, params.oid, request)
        if (obs instanceof Response) return obs
        deleteObservation(state, obs.id)
        return new HttpResponse(null, { status: 204 })
      }),
    ),

    http.post(
      `${API}/uploads`,
      allow(readers, async ({ request, principal }) => {
        const files = (await request.formData()).getAll('files').filter((part) => typeof part !== 'string')
        const answer = await receiveUpload(state, principal.allianceId, files, clock.now())
        if (answer.status === 202) return HttpResponse.json(answer.result, { status: 202 })
        return refusal(answer)
      }),
    ),

    http.post(
      `${API}/uploads/chunked`,
      allow(readers, async ({ request, principal }) => {
        const body: unknown = await request.json().catch(() => null)
        const answer = startChunkedUpload(state, principal.allianceId, body, clock.now())
        if (answer.status === 201) return HttpResponse.json(answer.upload, { status: 201 })
        return refusal(answer)
      }),
    ),

    http.delete(
      `${API}/uploads/chunked/:uid`,
      allow(readers, ({ params, principal }) => {
        const answer = discardChunkedUpload(state, principal.allianceId, params.uid, clock.now())
        if (answer.status === 204) return new HttpResponse(null, { status: 204 })
        return refusal(answer)
      }),
    ),

    http.put(
      `${API}/uploads/chunked/:uid/chunks/:number`,
      allow(readers, async ({ request, params, principal }) => {
        const bytes = await request.arrayBuffer()
        const answer = receiveChunk(state, principal.allianceId, params.uid, Number(params.number), bytes, clock.now())
        if (answer.status === 204) return new HttpResponse(null, { status: 204 })
        return refusal(answer)
      }),
    ),

    http.post(
      `${API}/uploads/chunked/:uid/complete`,
      allow(readers, async ({ params, principal }) => {
        const answer = await completeChunkedUpload(state, principal.allianceId, params.uid, clock.now())
        if (answer.status === 202) return HttpResponse.json(answer.result, { status: 202 })
        return refusal(answer)
      }),
    ),

    http.get(
      `${API}/observations/:oid/media`,
      allow(readers, async ({ request, params, principal }) => {
        const obs = findObservation(principal, params.oid)
        if (!obs?.media) return problem(404, 'not-found', 'The alliance has no such observation, or its file is not available.')
        return mediaResponse(obs.media.bytes ?? (await loadMedia(obs.media.file)), obs.media.contentType, request.headers.get('Range'))
      }),
    ),

    http.get(
      `${API}/observations/:oid/frames/:frame_ms`,
      allow(readers, async ({ params, principal }) => {
        if (!/^-?\d+$/.test(String(params.frame_ms))) return problem(400, 'bad-request', 'frame_ms must be a whole number.')
        const frameMs = Number(params.frame_ms)
        if (!findObservation(principal, params.oid)?.pictureTimes.includes(frameMs)) {
          return problem(404, 'not-found', 'The alliance has no such observation, or it has no picture of this frame.')
        }
        return new HttpResponse(await loadFrame(frameMs), { headers: { 'Content-Type': 'image/jpeg' } })
      }),
    ),

    // Like the server: any other API path is a problem+json 404.
    http.all(`${API}/*`, () => problem(404, 'not-found')),
  ]

  return { clock, state, handlers }
}
