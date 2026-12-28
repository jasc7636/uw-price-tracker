// Uploading one file in chunks to the fake backend. Once it is complete, it
// goes the way of any other upload.
import type { ChunkedUpload } from '../api/types'
import { ulid } from './ids'
import type { State, StoredChunkedUpload } from './state'
import { queueFull, takeFiles, type Refusal, type UploadAnswer } from './uploads'

const badRequest = (detail: string): Refusal => ({ status: 400, type: 'bad-request', detail })
const NOT_FOUND: Refusal = { status: 404, type: 'not-found', detail: 'The alliance has no such unfinished upload.' }

const chunksOf = ({ size, chunkSize }: StoredChunkedUpload) => Math.ceil(size / chunkSize)
const find = (state: State, allianceId: string, id: unknown) =>
  state.chunkedUploads.find((u) => u.id === id && u.allianceId === allianceId)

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
  const full = queueFull(state, allianceId, 1)
  if (full) return full
  const upload = { id: ulid(now), allianceId, file, size: size as number, chunkSize: chunkBytes, startedAt: now, chunks: new Map() }
  state.chunkedUploads.push(upload)
  return { status: 201, upload: { id: upload.id, chunk_size: chunkBytes, chunks: chunksOf(upload) } }
}

export function receiveChunk(state: State, allianceId: string, id: unknown, number: number, bytes: ArrayBuffer): { status: 204 } | Refusal {
  const upload = find(state, allianceId, id)
  if (!upload) return NOT_FOUND
  const count = chunksOf(upload)
  if (!Number.isInteger(number) || number < 1 || number > count) return badRequest(`The upload has the chunks 1 to ${count}.`)
  const size = number < count ? upload.chunkSize : upload.size - (count - 1) * upload.chunkSize
  if (bytes.byteLength !== size) return badRequest(`Chunk ${number} must have exactly ${size} bytes.`)
  upload.chunks.set(number, bytes)
  return { status: 204 }
}

export async function completeChunkedUpload(state: State, allianceId: string, id: unknown, now: Date): Promise<UploadAnswer> {
  const upload = find(state, allianceId, id)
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
  if (answer.status !== 429) state.chunkedUploads = state.chunkedUploads.filter((u) => u !== upload)
  return answer
}
