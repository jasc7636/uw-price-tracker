// Uploading to the fake backend: checking files the way the server does, the
// queue with its caps, and the worker that reads one file after another as
// the backend's clock moves on.
import type { Rejection, UploadedFile, UploadResult } from '../api/types'
import { ulid } from './ids'
import { ocrResult } from './seed'
import type { State, StoredObservation } from './state'

interface FileType {
  kind: StoredObservation['kind']
  contentType: string
}

/** How long a file waits at least, and how long reading it takes. */
const WAIT_MS = 2_000
const READ_MS = { image: 4_000, video: 12_000 }

const MAX_FILES = 20

/** The first bytes as text, one character per byte. */
const head = (bytes: ArrayBuffer, length: number) => String.fromCharCode(...new Uint8Array(bytes.slice(0, length)))

/** The type by the first bytes, never by the file's name. */
function sniff(bytes: ArrayBuffer): FileType | null {
  const start = head(bytes, 12)
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return { kind: 'image', contentType: 'image/png' }
  if (start.startsWith('\xff\xd8\xff')) return { kind: 'image', contentType: 'image/jpeg' }
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return { kind: 'image', contentType: 'image/webp' }
  if (start.slice(4, 8) !== 'ftyp') return null
  return { kind: 'video', contentType: start.endsWith('qt  ') ? 'video/quicktime' : 'video/mp4' }
}

/** A video's length from its movie header (`mvhd`); null when it has none. */
function videoSeconds(bytes: ArrayBuffer): number | null {
  const all = new Uint8Array(bytes)
  const name = [...'mvhd'].map((c) => c.charCodeAt(0))
  const at = all.findIndex((_, i) => name.every((c, j) => all[i + j] === c))
  if (at < 0) return null
  const view = new DataView(bytes, at + 4)
  // Version 1 has 64-bit times.
  return view.getUint8(0) === 1 ? Number(view.getBigUint64(24)) / view.getUint32(20) : view.getUint32(16) / view.getUint32(12)
}

function check(bytes: ArrayBuffer, type: FileType | null, { maxFileBytes, maxVideoSeconds }: State['limits']): Rejection | null {
  if (!type) return { type: 'unsupported_media_type', detail: 'Only PNG, JPEG and WebP images and MP4 and MOV videos are accepted.' }
  if (bytes.byteLength > maxFileBytes) return { type: 'file_too_large', detail: `A file may be at most ${maxFileBytes} bytes.` }
  const unreadable: Rejection = { type: 'unreadable', detail: "The file's headers can't be read; it may be damaged or cut off." }
  if (type.kind === 'video') {
    const seconds = videoSeconds(bytes)
    if (seconds == null) return unreadable
    if (seconds > maxVideoSeconds) {
      return { type: 'video_too_long', detail: `The video is ${seconds.toFixed(1)} s long; it may be at most ${maxVideoSeconds} s.` }
    }
  }
  if (type.contentType === 'image/png' && head(bytes, 16).slice(12) !== 'IHDR') return unreadable
  return null
}

async function hashOf(bytes: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const isPending = (o: StoredObservation) => o.status === 'queued' || o.status === 'processing'

/** Why an upload was refused. */
export type Refusal =
  | { status: 400 | 404 | 409 | 413 | 415; type: string; detail: string; errors?: { pointer: string; detail: string }[] }
  | { status: 429; type: 'queue-full'; detail: string; retryAfter: number }
export type UploadAnswer = { status: 202; result: UploadResult } | Refusal

/** The 429 when `files` more files would exceed a cap. */
export function queueFull(state: State, allianceId: string, files: number): Refusal | null {
  const { queuePerAlliance, queueTotal } = state.limits
  const pending = state.observations.filter(isPending)
  const own = pending.filter((o) => o.allianceId === allianceId).length
  const refuse = (detail: string, jobsAhead: number): Refusal => ({
    status: 429,
    type: 'queue-full',
    detail,
    retryAfter: Math.min(Math.max(jobsAhead * 2, 30), 600),
  })
  if (own + files > queuePerAlliance) {
    return refuse(
      `Your alliance can have at most ${queuePerAlliance} files waiting for or in processing. Try again once some of them are processed.`,
      own,
    )
  }
  if (pending.length + files > queueTotal) {
    return refuse('Server busy: too many files are waiting for processing. Try again later.', pending.length)
  }
  return null
}

/** The answer when no file was accepted. */
function allRejected(reasons: Rejection[]): UploadAnswer {
  const errors = reasons.map((r, i) => ({ pointer: `/files/${i}`, detail: `${r.type}: ${r.detail}` }))
  const all = (type: Rejection['type']) => reasons.every((r) => r.type === type)
  if (all('unsupported_media_type')) return { status: 415, type: 'unsupported-media-type', detail: 'No file has a supported type.', errors }
  if (all('file_too_large')) return { status: 413, type: 'payload-too-large', detail: 'Every file is too large.', errors }
  return { status: 400, type: 'bad-request', detail: 'No file was accepted.', errors }
}

/** Takes the files of one upload request. */
export async function receiveUpload(state: State, allianceId: string, files: File[], now: Date): Promise<UploadAnswer> {
  const { maxRequestBytes } = state.limits
  const full = queueFull(state, allianceId, 1)
  if (full) return full
  if (files.reduce((sum, f) => sum + f.size, 0) > maxRequestBytes) {
    return { status: 413, type: 'payload-too-large', detail: `An upload may be at most ${maxRequestBytes} bytes in total.` }
  }
  if (files.length === 0) return { status: 400, type: 'bad-request', detail: 'The request has no files.' }
  if (files.length > MAX_FILES) return { status: 400, type: 'bad-request', detail: `An upload may hold at most ${MAX_FILES} files.` }
  return takeFiles(state, allianceId, files, now, now)
}

/** Takes files into the queue: all that are accepted, or none when the queue is full. They count as uploaded at `uploadedAt`. */
export async function takeFiles(state: State, allianceId: string, files: File[], now: Date, uploadedAt: Date): Promise<UploadAnswer> {
  const added: StoredObservation[] = []
  const results: UploadedFile[] = []
  for (const file of files) {
    const bytes = await file.arrayBuffer()
    const type = sniff(bytes)
    const error = check(bytes, type, state.limits)
    if (!type || error) {
      results.push({ file: file.name, error: error! })
      continue
    }
    const hash = await hashOf(bytes)
    const existing = [...state.observations, ...added].find((o) => o.allianceId === allianceId && o.hash === hash)
    const observation: StoredObservation = existing ?? {
      id: ulid(now),
      version: 1,
      allianceId,
      kind: type.kind,
      status: 'queued',
      file_name: file.name,
      media: { file: file.name, contentType: type.contentType, bytes },
      hash,
      uploaded_at: uploadedAt.toISOString(),
      captured_at: uploadedAt.toISOString(),
      language: null,
      screens: [],
      cities: [],
      error: null,
      processing_ms: null,
      readings: [],
      pictureTimes: [],
    }
    if (!existing) added.push(observation)
    results.push({
      file: file.name,
      id: observation.id,
      kind: observation.kind,
      status: observation.status,
      duplicate: existing != null,
      editable: existing == null,
    })
  }

  const reasons = results.flatMap((r) => r.error ?? [])
  if (reasons.length === results.length) return allRejected(reasons)
  if (added.length === 0) return { status: 202, result: { observations: results } }
  const overCap = queueFull(state, allianceId, added.length)
  if (overCap) return overCap

  for (const observation of added) {
    const free = Math.max(0, ...state.observations.map((o) => (o.job ? o.job.startsAt + READ_MS[o.kind] : 0)))
    observation.job = { startsAt: Math.max(now.getTime() + WAIT_MS, free) }
    state.observations.push(observation)
  }
  const editToken = newEditToken(state, allianceId, added.map((o) => o.id), now)
  return { status: 202, result: { edit_token: editToken, observations: results } }
}

/** A new token that may change the observations with these IDs. */
export function newEditToken(state: State, allianceId: string, covers: string[], now: Date): string {
  const token = `uwe_fake${ulid(now)}`
  state.tokens.set(token, { allianceId, role: 'edit', covers })
  return token
}

/**
 * What the worker has done by `now`. A file whose name contains "fail" can't
 * be read. The others get the OCR result of the test medium with their name,
 * or of one of their kind.
 */
export function workQueue(state: State, now: Date) {
  for (const observation of state.observations) {
    const { job, kind } = observation
    if (!job) continue
    if (now.getTime() >= job.startsAt) observation.status = 'processing'
    if (now.getTime() < job.startsAt + READ_MS[kind]) continue
    delete observation.job
    observation.version++
    if (observation.file_name.includes('fail')) {
      Object.assign(observation, { status: 'failed', error: `The file can't be read as ${kind === 'video' ? 'a video' : 'an image'}.` })
    } else {
      Object.assign(observation, { status: 'done', ...ocrResult(observation.file_name, kind) })
    }
  }
}

/** Deletes an observation, and the edit tokens that cover no other one. */
export function deleteObservation(state: State, id: string) {
  state.observations = state.observations.filter((o) => o.id !== id)
  for (const [token, { covers }] of state.tokens) {
    if (covers?.includes(id) && !state.observations.some((o) => covers.includes(o.id))) state.tokens.delete(token)
  }
}
