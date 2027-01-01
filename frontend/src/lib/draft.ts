// The changes to an upload that aren't saved yet, and the PATCH they become.
import type { City, Item, Observation, ObservationPatch, Problem, Reading } from '../api/types'
import { inSameCycle } from './cycles'
import { toLocalInput } from './format'
import { READING_FIELDS, type ReadingField } from './readings'
import { percentOf } from './rules'

/** What the inputs of a reading hold. Empty means no value: for the stock, that it isn't known. */
export type ReadingInput = Record<ReadingField, string>

/** A reading the OCR missed. Its ID is only for this draft. */
export interface AddedReading {
  id: string
  input: ReadingInput
}

export interface Draft {
  /** The inputs that differ from the saved values, by the reading's ID. */
  changed: Record<string, Partial<ReadingInput>>
  /** The saved values of the readings to confirm, by their ID. One with changed inputs is corrected instead. */
  confirmed: Record<string, ReadingInput>
  /** The IDs of the readings to delete. Their changed inputs and confirmations are kept, in case one is restored. */
  deleted: string[]
  added: AddedReading[]
  /** The new capture time as its input holds it; null when it is unchanged. */
  capturedAt: string | null
}

export const EMPTY_DRAFT: Draft = { changed: {}, confirmed: {}, deleted: [], added: [], capturedAt: null }

/** The saved values of a reading, as its inputs hold them. */
export const inputOf = (reading: Reading) =>
  Object.fromEntries(READING_FIELDS.map(({ key }) => [key, String(reading[key]?.value ?? '')])) as ReadingInput

/**
 * The inputs once `field` holds `value`. A new price brings its percentage
 * along, as the game would show it, when the good's base price is known. The
 * percentage can still be changed by hand afterwards.
 */
export function withValue(input: ReadingInput, field: ReadingField, value: string): ReadingInput {
  const next = { ...input, [field]: value }
  const pct = field === 'price' && value !== '' ? percentOf(next.item, Number(value)) : null
  return pct === null ? next : { ...next, price_pct: String(pct) }
}

export function changeReading(draft: Draft, reading: Reading, field: ReadingField, value: string): Draft {
  const { [reading.id]: before, ...others } = draft.changed
  const saved = inputOf(reading)
  const next = withValue({ ...saved, ...before }, field, value)
  // An input with its saved value again is no change.
  const changes = Object.fromEntries(READING_FIELDS.flatMap(({ key }) => (next[key] === saved[key] ? [] : [[key, next[key]]])))
  return { ...draft, changed: Object.keys(changes).length > 0 ? { ...others, [reading.id]: changes } : others }
}

export const confirmReading = (draft: Draft, reading: Reading): Draft => ({
  ...draft,
  confirmed: { ...draft.confirmed, [reading.id]: inputOf(reading) },
})
export function unconfirmReading(draft: Draft, id: string): Draft {
  const { [id]: _, ...confirmed } = draft.confirmed
  return { ...draft, confirmed }
}

export const deleteReading = (draft: Draft, id: string): Draft => ({ ...draft, deleted: [...draft.deleted, id] })
export const restoreReading = (draft: Draft, id: string): Draft => ({ ...draft, deleted: draft.deleted.filter((d) => d !== id) })

let lastAdded = 0
/** Adds an empty reading. In an upload of one city it is most likely of that city. */
export function addReading(draft: Draft, { cities }: Observation): Draft {
  const input: ReadingInput = { city: cities.length === 1 ? cities[0]! : '', item: '', price: '', price_pct: '', stock: '' }
  return { ...draft, added: [...draft.added, { id: `new-${++lastAdded}`, input }] }
}
export const changeAdded = (draft: Draft, id: string, field: ReadingField, value: string): Draft => ({
  ...draft,
  added: draft.added.map((a) => (a.id === id ? { ...a, input: withValue(a.input, field, value) } : a)),
})
export const removeAdded = (draft: Draft, id: string): Draft => ({ ...draft, added: draft.added.filter((a) => a.id !== id) })

export const changeCapturedAt = (draft: Draft, { captured_at }: Observation, value: string): Draft => ({
  ...draft,
  capturedAt: value === toLocalInput(captured_at) ? null : value,
})

/** The readings to update, with the values to send: all of a confirmed one, but only the changed ones of another. One that is to be deleted needs no update. */
const updates = ({ changed, confirmed, deleted }: Draft): [string, Partial<ReadingInput>][] =>
  Object.entries({ ...confirmed, ...changed }).filter(([id]) => !deleted.includes(id))

/** How many changes a draft has. A reading counts once, however many of its fields were changed. */
export const countChanges = (draft: Draft) =>
  updates(draft).length + draft.deleted.length + draft.added.length + (draft.capturedAt === null ? 0 : 1)

/** Where a new capture time moves the readings: into the current price cycle, or an earlier one. Null: they stay where they are. */
export function cycleMove({ capturedAt }: Draft, { captured_at, uploaded_at }: Observation): 'current' | 'earlier' | null {
  const time = Date.parse(capturedAt ?? '')
  // The server refuses a time after the upload.
  if (Number.isNaN(time) || time > Date.parse(uploaded_at) || inSameCycle(time, Date.parse(captured_at))) return null
  return inSameCycle(time, Date.now()) ? 'current' : 'earlier'
}

/** Whether someone changed an upload between two answers. Every change of a reading gives it a new time. */
export function wasEdited(before: Observation, after: Observation): boolean {
  const edits = ({ captured_at, readings }: Observation) => JSON.stringify([captured_at, readings.map((r) => [r.id, r.edited_at ?? null])])
  return edits(before) !== edits(after)
}

/** What is wrong with a reading: with one of its fields, or (`reading`) with all of it. */
export type ReadingProblems = Partial<Record<ReadingField | 'reading', string>>

export interface DraftProblems {
  /** By the ID of the reading. */
  readings: Record<string, ReadingProblems | undefined>
  capturedAt: string | null
  /** Those that belong to no place on the page. */
  other: string[]
}

export const NO_PROBLEMS: DraftProblems = { readings: {}, capturedAt: null, other: [] }

/** The required inputs that are empty, which the server can't be asked about; null when there are none. */
export function missingValues(draft: Draft): DraftProblems | null {
  const readings: DraftProblems['readings'] = {}
  for (const [id, input] of [...updates(draft), ...draft.added.map(({ id, input }) => [id, input] as const)]) {
    const missing = READING_FIELDS.filter(({ key }) => key !== 'stock' && input[key] === '')
    if (missing.length > 0) readings[id] = Object.fromEntries(missing.map(({ key, label }) => [key, `${label} is missing.`]))
  }
  const capturedAt = draft.capturedAt === '' ? 'The capture time is missing.' : null
  return capturedAt || Object.keys(readings).length > 0 ? { readings, capturedAt, other: [] } : null
}

/** The values of the inputs as the API takes them. */
function valuesOf(input: Partial<ReadingInput>) {
  const { city, item, price, price_pct, stock } = input
  return {
    ...(city !== undefined && { city: city as City }),
    ...(item !== undefined && { item: item as Item }),
    ...(price !== undefined && { price: Number(price) }),
    ...(price_pct !== undefined && { price_pct: Number(price_pct) }),
    ...(stock !== undefined && { stock: stock === '' ? null : Number(stock) }),
  }
}

/** A confirmation is refused when somebody has edited the reading, so that it never overwrites a correction. */
const condition = ({ changed, confirmed }: Draft, id: string) => (confirmed[id] && !changed[id] ? { if_unedited: true as const } : {})

/** The one request that saves a draft without missing values, and the ID of the reading behind each entry of its `readings`. */
export function toPatch(draft: Draft): { patch: ObservationPatch; ids: string[] } {
  const entries = [
    ...updates(draft).map(([id, input]) => ({ id, entry: { id, ...valuesOf(input), ...condition(draft, id) } })),
    ...draft.deleted.map((id) => ({ id, entry: { id, delete: true as const } })),
    ...draft.added.map(({ id, input }) => ({ id, entry: valuesOf(input) as Required<ReturnType<typeof valuesOf>> })),
  ]
  const patch: ObservationPatch = {}
  if (draft.capturedAt !== null) patch.captured_at = new Date(draft.capturedAt).toISOString()
  if (entries.length > 0) patch.readings = entries.map(({ entry }) => entry)
  return { patch, ids: entries.map(({ id }) => id) }
}

/** The ID of the reading that an error of an answer to a PATCH is about, if it is about one. `ids`: from toPatch(). */
const readingOf = (pointer: string, ids: string[]) => ids[Number(pointer.match(/^\/readings\/(\d+)/)?.[1])]

/** The draft without the confirmations that were refused, because somebody has edited those readings. `ids`: from toPatch(). */
export const withoutRefused = (draft: Draft, errors: NonNullable<Problem['errors']>, ids: string[]): Draft =>
  errors.reduce((d, { pointer }) => {
    const id = readingOf(pointer, ids)
    return id === undefined ? d : unconfirmReading(d, id)
  }, draft)

/** Finds the place of each error of an answer to a PATCH. `ids`: from toPatch(). */
export function problemsOf(errors: NonNullable<Problem['errors']>, ids: string[]): DraftProblems {
  const problems: DraftProblems = { readings: {}, capturedAt: null, other: [] }
  for (const { pointer, detail } of errors) {
    const name = pointer.match(/^\/readings\/\d+\/(\w+)$/)?.[1]
    const id = readingOf(pointer, ids)
    if (id !== undefined) {
      const place = READING_FIELDS.find(({ key }) => key === name)?.key ?? 'reading'
      const ofReading = (problems.readings[id] ??= {})
      ofReading[place] = [ofReading[place], detail].filter(Boolean).join(' ')
    } else if (pointer === '/captured_at') {
      problems.capturedAt = detail
    } else {
      problems.other.push(detail)
    }
  }
  return problems
}
