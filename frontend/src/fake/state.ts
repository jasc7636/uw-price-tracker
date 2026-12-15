// The fake backend's in-memory state, and the API views derived from it the
// way the API contract describes them (consensus, cycles, counts).
import type { components } from '../api/schema'
import type { Alliance, City, Editor, Item, Observation, Price, Reading, ReadingStatus, Screen } from '../api/types'
import { cycleAt } from './clock'

type S = components['schemas']

/** Where the API lives, as in the contract's `servers`. */
export const API = '/api/v1'

export type Role = 'member' | 'admin' | 'edit'

export interface Principal {
  allianceId: string
  role: Role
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
  allianceId: string
  kind: 'image' | 'video'
  status: S['ObservationStatus']
  file_name: string
  /** The media file served at /observations/{id}/media; null when not available. */
  media: { file: string; contentType: string } | null
  uploaded_at: string
  captured_at: string
  screens: Screen[]
  cities: City[]
  error: string | null
  processing_ms: number | null
  readings: StoredReading[]
}

export interface State {
  alliances: StoredAlliance[]
  /** Every valid token and what it allows. A rotated token is removed. */
  tokens: Map<string, Principal>
  observations: StoredObservation[]
}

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
  /** Capture time of the reading: the observation's, plus the frame position in a video. */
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
      const time = new Date(obs.captured_at).getTime() + (reading.location?.frame_ms ?? 0)
      const key = `${city}|${item}`
      groups.set(key, [...(groups.get(key) ?? []), { obs, reading, city, item, price, pct, time }])
    }
  }

  const statusOf = new Map<string, ReadingStatus>()
  const prices: Price[] = []
  for (const entries of groups.values()) {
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
      captured_at: new Date(Math.max(...entries.map((e) => e.time))).toISOString(),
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

export function observationView(state: State, obs: StoredObservation, now: Date): Observation {
  const current = inCycle(obs.captured_at, now)
  const { statusOf } = consensus(state, obs.allianceId, now)
  const readings = obs.readings.map(({ rejected, ...reading }): Reading => {
    let status: ReadingStatus
    if (rejected) status = 'rejected'
    else if (!current) status = 'expired'
    else status = statusOf.get(readingKey(obs.id, reading.id)) ?? 'current'
    return { ...structuredClone(reading), status }
  })
  const count = (status: ReadingStatus) => readings.filter((r) => r.status === status).length
  const editedBy = (editor: Editor) => readings.some((r) => r.edited_by === editor)
  return {
    id: obs.id,
    kind: obs.kind,
    status: obs.status,
    file_name: obs.file_name,
    media_url: obs.media ? `${API}/observations/${obs.id}/media` : null,
    uploaded_at: obs.uploaded_at,
    captured_at: obs.captured_at,
    current_cycle: current,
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
