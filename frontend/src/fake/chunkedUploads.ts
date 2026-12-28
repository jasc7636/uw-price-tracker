// Uploading one file in chunks to the fake backend. Once it is complete, it
// goes the way of any other upload.
import type { ChunkedUpload } from '../api/types'
import { ulid } from './ids'
import type { State, StoredChunkedUpload } from './state'
import { queueFull, takeFiles, type Refusal, type UploadAnswer } from './uploads'

const badRequest = (detail: string): Refusal => ({ status: 400, type: 'bad-request', detail })
const NOT_FOUND: Refusal = { status: 404, type: 'not-found', detail: 'The alliance has no such unfinished upload.' }

const chunksOf = ({ size, chunkSize }: StoredChunkedUpload) => Math.ceil(size / chunkSize)
/** Those that haven't expired. */
const unfinished = ({ chunkedUploads, limits }: State, now: Date) =>
  chunkedUploads.filter((u) => now.getTime() < u.activeAt.getTime() + limits.unfinishedMinutes * 60_000)
const find = (state: State, allianceId: string, id: unknown, now: Date) =>
  unfinished(state, now).find((u) => u.id === id && u.allianceId === allianceId)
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
  const upload = find(state, allianceId, id, now)
  if (!upload) return NOT_FOUND
  end(state, upload)
  return { status: 204 }
}

export async function completeChunkedUpload(state: State, allianceId: string, id: unknown, now: Date): Promise<UploadAnswer> {
  const upload = find(state, allianceId, id, now)
  if (!upload) return NOT_FOUND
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
  // With a full queue, only this last step has to be repeated.
  if (answer.status !== 429) end(state, upload)
  return answer
}
