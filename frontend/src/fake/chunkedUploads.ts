// Uploading one file in chunks to the fake backend. Once it is complete, it
// goes the way of any other upload.
import type { ChunkedUpload } from '../api/types'
import { ulid } from './ids'
import type { State, StoredChunkedUpload } from './state'
import { deleteObservation, newEditToken, queueFull, takeFiles, type Refusal, type UploadAnswer } from './uploads'

const badRequest = (detail: string): Refusal => ({ status: 400, type: 'bad-request', detail })
const NOT_FOUND: Refusal = { status: 404, type: 'not-found', detail: 'The alliance has no such unfinished upload.' }

const chunksOf = ({ size, chunkSize }: StoredChunkedUpload) => Math.ceil(size / chunkSize)
/** Those that haven't expired. */
const known = ({ chunkedUploads, limits }: State, now: Date) =>
  chunkedUploads.filter((u) => now.getTime() < u.activeAt.getTime() + limits.unfinishedMinutes * 60_000)
const unfinished = (state: State, now: Date) => known(state, now).filter((u) => !u.observationId)
/** An upload that is unfinished or was accepted. */
const findKnown = (state: State, allianceId: string, id: unknown, now: Date) =>
  known(state, now).find((u) => u.id === id && u.allianceId === allianceId)
const find = (state: State, allianceId: string, id: unknown, now: Date) => {
  const upload = findKnown(state, allianceId, id, now)
  return upload?.observationId ? undefined : upload
}
const end = (state: State, upload: StoredChunkedUpload) => {
  state.chunkedUploads = state.chunkedUploads.filter((u) => u !== upload)
}

/** The 429 when the alliance or the server has too many unfinished uploads to start another. */
function tooManyUnfinished(state: State, allianceId: string, now: Date): Refusal | null {
  const { unfinishedPerAlliance, unfinishedTotal } = state.limits
  const all = unfinished(state, now)
  const refuse = (detail: string): Refusal => ({ status: 429, type: 'queue-full', detail, retryAfter: 60 })
  if (all.filter((u) => u.allianceId === allianceId).length >= unfinishedPerAlliance) {
    return refuse(
      `Your alliance can have at most ${unfinishedPerAlliance} unfinished uploads of large files. Try again once one of them is finished.`,
    )
  }
  if (all.length >= unfinishedTotal) return refuse('Server busy: too many large files are being sent. Try again later.')
  return null
}

export function startChunkedUpload(
  state: State,
  allianceId: string,
  body: unknown,
  now: Date,
): { status: 201; upload: ChunkedUpload } | Refusal {
  const { file, size } = (body ?? {}) as Partial<Record<'file' | 'size', unknown>>
  if (typeof file !== 'string' || file === '' || file.length > 255) return badRequest("file must be the file's name.")
  if (!Number.isInteger(size) || (size as number) < 1) return badRequest("size must be the file's size in bytes.")
  const { maxFileBytes, chunkBytes } = state.limits
  if ((size as number) > maxFileBytes) {
    return { status: 413, type: 'payload-too-large', detail: `A file may be at most ${maxFileBytes} bytes.` }
  }
  const full = queueFull(state, allianceId, 1) ?? tooManyUnfinished(state, allianceId, now)
  if (full) return full
  const upload: StoredChunkedUpload = {
    id: ulid(now),
    allianceId,
    file,
    size: size as number,
    chunkSize: chunkBytes,
    startedAt: now,
    activeAt: now,
    chunks: new Map(),
  }
  state.chunkedUploads.push(upload)
  return { status: 201, upload: { id: upload.id, chunk_size: chunkBytes, chunks: chunksOf(upload) } }
}

export function receiveChunk(
  state: State,
  allianceId: string,
  id: unknown,
  number: number,
  bytes: ArrayBuffer,
  now: Date,
): { status: 204 } | Refusal {
  const upload = find(state, allianceId, id, now)
  if (!upload) return NOT_FOUND
  const count = chunksOf(upload)
  if (!Number.isInteger(number) || number < 1 || number > count) return badRequest(`The upload has the chunks 1 to ${count}.`)
  const size = number < count ? upload.chunkSize : upload.size - (count - 1) * upload.chunkSize
  if (bytes.byteLength !== size) return badRequest(`Chunk ${number} must have exactly ${size} bytes.`)
  upload.chunks.set(number, bytes)
  upload.activeAt = now
  return { status: 204 }
}

export function discardChunkedUpload(state: State, allianceId: string, id: unknown, now: Date): { status: 204 } | Refusal {
  const upload = findKnown(state, allianceId, id, now)
  if (!upload) return NOT_FOUND
  if (upload.observationId) {
    if (!state.observations.some((o) => o.id === upload.observationId)) return NOT_FOUND
    deleteObservation(state, upload.observationId)
  }
  end(state, upload)
  return { status: 204 }
}

/** The answer to completing an accepted upload again: the same observation, with a new edit token in place of the old one. */
function completeAgain(state: State, allianceId: string, id: unknown, now: Date): UploadAnswer {
  const upload = findKnown(state, allianceId, id, now)
  const observation = state.observations.find((o) => o.id === upload?.observationId)
  if (!observation) return NOT_FOUND
  for (const [token, { covers }] of state.tokens) if (covers?.includes(observation.id)) state.tokens.delete(token)
  const { file_name: file, kind, status } = observation
  return {
    status: 202,
    result: {
      edit_token: newEditToken(state, allianceId, [observation.id], now),
      observations: [{ file, id: observation.id, kind, status, duplicate: false, editable: true }],
    },
  }
}

export async function completeChunkedUpload(state: State, allianceId: string, id: unknown, now: Date): Promise<UploadAnswer> {
  const upload = find(state, allianceId, id, now)
  if (!upload) return completeAgain(state, allianceId, id, now)
  const numbers = Array.from({ length: chunksOf(upload) }, (_, i) => i + 1)
  const missing = numbers.filter((number) => !upload.chunks.has(number))
  if (missing.length > 0) {
    return {
      status: 409,
      type: 'conflict',
      detail: `Chunks of the file are missing: ${missing.join(', ')}.`,
      errors: missing.map((number) => ({ pointer: `/chunks/${number}`, detail: "This chunk hasn't arrived." })),
    }
  }
  const file = new File(numbers.map((number) => upload.chunks.get(number)!), upload.file)
  const answer = await takeFiles(state, allianceId, [file], now, upload.startedAt)
  const accepted = answer.status === 202 ? answer.result.observations.find((o) => o.editable) : undefined
  if (accepted) {
    upload.observationId = accepted.id
    upload.chunks.clear()
  } else if (answer.status !== 429) {
    // With a full queue, only this last step has to be repeated.
    end(state, upload)
  }
  return answer
}
