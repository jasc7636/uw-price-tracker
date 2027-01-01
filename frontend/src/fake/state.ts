// The fake backend's in-memory state, and the API views derived from it the
// way the API contract describes them (consensus, cycles, counts).
import rules from '../../../rules/rules.json'
import type { components } from '../api/schema'
import type { Alliance, City, Coverage, Editor, Item, Language, Observation, ObservationSummary, Price, Reading, ReadingStatus, Screen } from '../api/types'
import { cycleAt } from './clock'

type S = components['schemas']

/** Where the API lives, as in the contract's `servers`. */
export const API = '/api/v1'

export type Role = 'member' | 'admin' | 'edit'

export interface Principal {
  allianceId: string
  role: Role
  /** The IDs of the observations an edit token may change. */
  covers?: string[]
}

export interface StoredAlliance {
  id: string
  name: string
  created_at: string
}

/** A reading as stored: its status is derived, except for a rejection. */
export type StoredReading = Omit<Reading, 'status'> & { rejected: boolean }

export interface StoredObservation {
  id: string
  /** Goes up with every edit, and when the worker is done. */
  version: number
  allianceId: string
  kind: 'image' | 'video'
  status: S['ObservationStatus']
  file_name: string
  /** The media file served at /observations/{id}/media; null when not available. */
  media: { file: string; contentType: string; /** The content of an uploaded file; a seeded one is loaded. */ bytes?: ArrayBuffer } | null
  /** The times of a recording's frames that have a picture, in milliseconds: those its readings were read from. */
  pictureTimes: number[]
  /** SHA-256 of an uploaded file. */
  hash?: string
  /** When the worker starts reading the file. Gone once it was read. */
  job?: { startsAt: number }
  uploaded_at: string
  captured_at: string
  language: Language | null
  screens: Screen[]
  cities: City[]
  error: string | null
  processing_ms: number | null
  readings: StoredReading[]
  /** How many readings were ever added by hand: their IDs are not given out again. */
  added?: number
}

/** A file that is sent in chunks. */
export interface StoredChunkedUpload {
  id: string
  allianceId: string
  file: string
  size: number
  chunkSize: number
  startedAt: Date
  /** When its last chunk arrived, or its start before the first one. It expires some time after. */
  activeAt: Date
  /** The chunks that have arrived, by their number from 1. */
  chunks: Map<number, ArrayBuffer>
  /** The observation it became. It isn't unfinished any more, but completing can be repeated until it expires. */
  observationId?: string
}

export interface State {
  alliances: StoredAlliance[]
  /** Every valid token and what it allows. A rotated token is removed. */
  tokens: Map<string, Principal>
  observations: StoredObservation[]
  /** Unfinished or accepted. Expired ones stay here, but count as gone. */
  chunkedUploads: StoredChunkedUpload[]
  /** When alliances were created within the last hour, oldest first. */
  creations: number[]
  /** The server's configured limits, with its defaults. */
  limits: {
    maxFileBytes: number
    maxRequestBytes: number
    /** The size of each chunk of a file sent in chunks. */
    chunkBytes: number
    /** Unfinished uploads in chunks, of one alliance and of all. */
    unfinishedPerAlliance: number
    unfinishedTotal: number
    /** How long after its last chunk an unfinished upload expires. */
    unfinishedMinutes: number
    maxVideoSeconds: number
    /** Files waiting for or in processing, of one alliance and of all. */
    queuePerAlliance: number
    queueTotal: number
    /** Alliances one client may create within an hour. */
    alliancesPerHour: number
  }
}

export interface ObservationFilter {
  /** Only these, when there are any. */
  ids: string[]
  city: string | null
  item: string | null
  status: string | null
  /** Only captured in the current cycle. */
  currentCycle: boolean
  /** Only those that need a review (true), or all others (false). */
  needsReview: boolean | null
}

/** A place in the list: after the upload with this time and ID, whether or not it still exists. */
export type Cursor = Pick<StoredObservation, 'captured_at' | 'id'>

const readingKey = (observationId: string, readingId: string) => `${observationId}/${readingId}`

function inCycle(at: string, now: Date): boolean {
  const { start, end } = cycleAt(now)
  const t = new Date(at).getTime()
  return t >= start.getTime() && t < end.getTime()
}

function minConfidence(r: StoredReading): number {
  return Math.min(r.price?.confidence ?? 1, r.price_pct?.confidence ?? 1)
}

interface Entry {
  obs: StoredObservation
  reading: StoredReading
  city: City
  item: Item
  price: number
  pct: number
  /** Capture time of the observation. */
  time: number
}

/** The current prices of an alliance, and the status of every reading behind them. */
export function consensus(state: State, allianceId: string, now: Date) {
  const groups = new Map<string, Entry[]>()
  for (const obs of state.observations) {
    if (obs.allianceId !== allianceId || obs.status !== 'done' || !inCycle(obs.captured_at, now)) continue
    for (const reading of obs.readings) {
      const city = reading.city?.value
      const item = reading.item?.value
      const price = reading.price?.value
      const pct = reading.price_pct?.value
      if (reading.rejected || city == null || item == null || price == null || pct == null) continue
      const time = new Date(obs.captured_at).getTime()
      const key = `${city}|${item}`
      groups.set(key, [...(groups.get(key) ?? []), { obs, reading, city, item, price, pct, time }])
    }
  }

  const statusOf = new Map<string, ReadingStatus>()
  const prices: Price[] = []
  for (const group of groups.values()) {
    // Newest first, so that the sorts below let the newest win a tie.
    const entries = group.sort((a, b) => b.time - a.time || b.obs.id.localeCompare(a.obs.id) || b.reading.id.localeCompare(a.reading.id))
    const pair = (e: Entry) => `${e.price}|${e.pct}`
    const newestEdit = (editor: Editor) =>
      entries
        .filter((e) => e.reading.edited_by === editor)
        .sort((a, b) => (b.reading.edited_at ?? '').localeCompare(a.reading.edited_at ?? ''))[0]
    const edit = newestEdit('admin') ?? newestEdit('uploader')

    let winner: string
    if (edit) {
      winner = pair(edit)
    } else {
      const votes = new Map<string, { weight: number; newest: number }>()
      for (const e of entries) {
        const v = votes.get(pair(e)) ?? { weight: 0, newest: 0 }
        votes.set(pair(e), { weight: v.weight + minConfidence(e.reading), newest: Math.max(v.newest, e.time) })
      }
      winner = [...votes.entries()].sort((a, b) => b[1].weight - a[1].weight || b[1].newest - a[1].newest)[0]![0]
    }
    for (const e of entries) statusOf.set(readingKey(e.obs.id, e.reading.id), pair(e) === winner ? 'current' : 'conflict')

    const agreeing = entries.filter((e) => pair(e) === winner)
    const source = edit ?? [...agreeing].sort((a, b) => minConfidence(b.reading) - minConfidence(a.reading) || b.time - a.time)[0]!
    const withStock = entries.filter((e) => e.reading.stock?.value != null)
    const current = [...withStock].sort((a, b) => b.time - a.time)[0]
    const max = [...withStock].sort((a, b) => b.reading.stock!.value! - a.reading.stock!.value!)[0]
    const ref = (e: Entry | undefined) => (e ? { observation_id: e.obs.id, reading_id: e.reading.id } : null)
    prices.push({
      city: source.city,
      item: source.item,
      price: source.price,
      price_pct: source.pct,
      current_stock: current?.reading.stock?.value ?? null,
      max_stock: max?.reading.stock?.value ?? null,
      captured_at: new Date(Math.max(...agreeing.map((e) => e.time))).toISOString(),
      readings: entries.length,
      conflict: entries.some((e) => pair(e) !== winner),
      edited_by: source.reading.edited_by ?? null,
      price_source: ref(source),
      current_stock_source: ref(current),
      max_stock_source: ref(max),
    })
  }
  prices.sort((a, b) => a.city.localeCompare(b.city) || a.item.localeCompare(b.item))
  return { prices, statusOf }
}

/** How many prices each city has: cities without any first, then by fewest, equal ones by name. */
export function coverageOf(state: State, allianceId: string, now: Date): Omit<Coverage, 'valid_until'> {
  const { prices } = consensus(state, allianceId, now)
  const capturedAt = new Map(state.observations.map((o) => [o.id, o.captured_at]))
  const cities = (rules.cities as City[]).map((city) => {
    const known = prices.filter((p) => p.city === city)
    const stockTimes = known.flatMap((p) => (p.current_stock_source ? [capturedAt.get(p.current_stock_source.observation_id)!] : []))
    return {
      city,
      prices: known.length,
      items_missing: rules.items.map((i) => i.name as Item).filter((item) => !known.some((p) => p.item === item)),
      conflicts: known.filter((p) => p.conflict).length,
      last_captured_at: stockTimes.sort().at(-1) ?? null,
    }
  })
  cities.sort((a, b) => a.prices - b.prices || (a.city < b.city ? -1 : 1))
  const without = cities.filter((c) => c.prices === 0).length
  return { summary: { cities_total: cities.length, with_prices: cities.length - without, without_prices: without }, cities }
}

export function observationView(state: State, obs: StoredObservation, now: Date): Observation {
  const current = inCycle(obs.captured_at, now)
  const { statusOf } = consensus(state, obs.allianceId, now)
  const readings = obs.readings.map(({ rejected, ...reading }): Reading => {
    let status: ReadingStatus
    if (rejected) status = 'rejected'
    else if (!current) status = 'expired'
    else status = statusOf.get(readingKey(obs.id, reading.id)) ?? 'conflict'
    return { ...structuredClone(reading), status }
  })
  const count = (status: ReadingStatus) => readings.filter((r) => r.status === status).length
  const frames = readings.flatMap((r) => r.locations.flatMap((place) => place.frame_ms ?? []))
  const editedBy = (editor: Editor) => readings.some((r) => r.edited_by === editor)
  return {
    id: obs.id,
    version: obs.version,
    kind: obs.kind,
    status: obs.status,
    file_name: obs.file_name,
    media_url: obs.media ? `${API}/observations/${obs.id}/media` : null,
    preview_url: frames.length > 0 ? `${API}/observations/${obs.id}/frames/${Math.min(...frames)}` : null,
    uploaded_at: obs.uploaded_at,
    captured_at: obs.captured_at,
    current_cycle: current,
    language: obs.language,
    screens: [...obs.screens],
    cities: [...obs.cities],
    summary: {
      readings: readings.length,
      current: count('current'),
      conflict: count('conflict'),
      rejected: count('rejected'),
      expired: count('expired'),
      warnings: readings.filter((r) => r.warnings.length > 0).length,
    },
    edited_by: editedBy('admin') ? 'admin' : editedBy('uploader') ? 'uploader' : null,
    error: obs.error,
    processing_ms: obs.processing_ms,
    readings,
  }
}

export const writeCursor = ({ captured_at, id }: Cursor) => btoa(`${captured_at}|${id}`)

/** The place a cursor stands for; null when writeCursor() didn't make it. */
export function readCursor(text: string): Cursor | null {
  try {
    const [captured_at, id] = atob(text).split('|')
    return captured_at && id ? { captured_at, id } : null
  } catch {
    return null
  }
}

/** Newest capture first, as the server orders them. */
const newestFirst = (a: Cursor, b: Cursor) => Date.parse(b.captured_at) - Date.parse(a.captured_at) || b.id.localeCompare(a.id)

/** The part of a list, newest first, that comes after the cursor; all of it without one. */
export const listAfter = (list: StoredObservation[], cursor: Cursor | null) =>
  cursor ? list.filter((o) => newestFirst(o, cursor) > 0) : list

/** Whether it is of the current cycle and has a reading in conflict or rejected that nobody has edited. */
const needsReview = (state: State, obs: StoredObservation, now: Date) =>
  inCycle(obs.captured_at, now) &&
  observationView(state, obs, now).readings.some((r) => (r.status === 'conflict' || r.status === 'rejected') && !r.edited_by)

/** The alliance's observations that pass the filter, newest upload first. City and good may be of different readings. */
export function listObservations(state: State, allianceId: string, filter: ObservationFilter, now: Date): StoredObservation[] {
  return state.observations
    .filter(
      (o) =>
        o.allianceId === allianceId &&
        (filter.ids.length === 0 || filter.ids.includes(o.id)) &&
        (!filter.city || o.readings.some((r) => r.city?.value === filter.city)) &&
        (!filter.item || o.readings.some((r) => r.item?.value === filter.item)) &&
        (!filter.status || o.status === filter.status) &&
        (!filter.currentCycle || inCycle(o.captured_at, now)) &&
        (filter.needsReview == null || needsReview(state, o, now) === filter.needsReview),
    )
    .sort(newestFirst)
}

/** An observation as the list shows it: without its readings. */
export function summaryView(state: State, obs: StoredObservation, now: Date): ObservationSummary {
  const { version: _version, readings: _readings, error: _error, processing_ms: _ms, ...summary } = observationView(state, obs, now)
  return summary
}

const PRICE_COLUMNS = [
  'city',
  'item',
  'price',
  'price_pct',
  'max_stock',
  'current_stock',
  'captured_at',
  'readings',
  'conflict',
  'edited_by',
] as const
const SOURCE_COLUMNS = ['price_source', 'current_stock_source', 'max_stock_source'] as const

/** Prices as CSV: the Price fields, with each source as the ID of its observation. */
export function pricesCsv(prices: Price[]): string {
  const cell = (value: string | number | boolean | null | undefined) => {
    const text = String(value ?? '')
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  const rows = prices.map((p) => [
    ...PRICE_COLUMNS.map((column) => (column === 'captured_at' ? p.captured_at.replace(/\.\d+Z$/, 'Z') : p[column])),
    ...SOURCE_COLUMNS.map((column) => p[column]?.observation_id),
  ])
  const header = [...PRICE_COLUMNS, ...SOURCE_COLUMNS.map((column) => `${column}_observation_id`)]
  return [header, ...rows].map((row) => `${row.map(cell).join(',')}\n`).join('')
}

export function allianceView(state: State, principal: Principal, origin: string, now: Date): Alliance {
  const alliance = state.alliances.find((a) => a.id === principal.allianceId)!
  const memberToken = [...state.tokens].find(([, p]) => p.allianceId === alliance.id && p.role === 'member')?.[0]
  const { prices } = consensus(state, alliance.id, now)
  const observations = state.observations.filter((o) => o.allianceId === alliance.id)
  const lastUpload = observations.map((o) => o.uploaded_at).sort().at(-1) ?? null
  return {
    id: alliance.id,
    name: alliance.name,
    created_at: alliance.created_at,
    role: principal.role === 'admin' ? 'admin' : 'member',
    member_url: `${origin}/#${memberToken}`,
    stats: {
      cities_with_prices: new Set(prices.map((p) => p.city)).size,
      prices: prices.length,
      conflicts: prices.filter((p) => p.conflict).length,
      observations: observations.filter((o) => inCycle(o.captured_at, now)).length,
      observations_processing: observations.filter((o) => o.status === 'queued' || o.status === 'processing').length,
      last_upload_at: lastUpload,
    },
  }
}
