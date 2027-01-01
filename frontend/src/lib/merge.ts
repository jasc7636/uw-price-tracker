// What someone else did to an upload meanwhile, brought together with the changes to it that aren't saved yet.
import type { Observation, Reading } from '../api/types'
import { countChanges, inputOf, updates, type Draft, type ReadingInput } from './draft'
import { formatNumber, toLocalInput } from './format'
import { READING_FIELDS, readingTitle, type ReadingField } from './readings'

/**
 * What one had wanted for a reading that someone else changed first. `input`
 * has the values one had changed or confirmed. Price and percentage are always
 * both there or not: they only fit together.
 */
export type Mine = { kind: 'correct' | 'confirm'; input: Partial<ReadingInput> } | { kind: 'delete' }

/** What someone else changed since the page was loaded, and what one had wanted there oneself. */
export interface Meanwhile {
  /** The IDs of the readings that were changed or added. */
  changed: ReadonlySet<string>
  capturedAt: boolean
  /** By the ID of the reading. */
  mine: Readonly<Record<string, Mine | undefined>>
  /** As the input of the capture time holds it. */
  myTime: string | null
}

export const NOTHING_MEANWHILE: Meanwhile = { changed: new Set(), capturedAt: false, mine: {}, myTime: null }

export interface Merged extends Meanwhile {
  /** The changes that are left to save. What was saved already, and what gave way to someone else's change, is gone. */
  draft: Draft
  /** How many of the changed readings are new. */
  added: number
  /** How many readings someone else deleted. */
  deleted: number
  /** The names of the readings one had changed and someone else deleted. */
  lost: string[]
}

const isSameValue = (field: ReadingField, a: string, b: string) =>
  a === b || (field !== 'city' && field !== 'item' && a !== '' && b !== '' && Number(a) === Number(b))

/** The fields in which a reading has another value than `input`. */
function differing(reading: Reading, input: Partial<ReadingInput>) {
  const saved = inputOf(reading)
  return READING_FIELDS.filter(({ key }) => input[key] !== undefined && !isSameValue(key, input[key], saved[key]))
}
const holds = (reading: Reading, input: Partial<ReadingInput>) => differing(reading, input).length === 0

/** Every change of a reading gives it a new time. Being read again may not, but brings other values. */
const isUnchanged = (before: Reading | undefined, now: Reading) =>
  before !== undefined && (before.edited_at ?? null) === (now.edited_at ?? null) && holds(now, inputOf(before))

const isOf = (reading: Reading | undefined, { city, item }: Partial<ReadingInput>) =>
  Boolean(city && item) && reading?.city?.value === city && reading?.item?.value === item

/** The values one wants for a reading, with the price for a changed percentage and the other way round. */
const withBothPrices = (original: Reading, input: Partial<ReadingInput>): Partial<ReadingInput> => {
  if (input.price === undefined && input.price_pct === undefined) return input
  const { price, price_pct } = inputOf(original)
  return { price, price_pct, ...input }
}

/**
 * Brings a draft that was made on `before` to `now`, the newest state of the
 * upload. Where both changed the same reading, whichever of its fields, the
 * saved state stays, and what the draft had for it becomes `mine`. Where both
 * did the same, it is saved: so are changes whose answer got lost. `earlier`:
 * what was found before, where one may have wanted something too.
 */
export function merge(draft: Draft, before: Observation, now: Observation, earlier: Meanwhile): Merged {
  const old = new Map(before.readings.map((r) => [r.id, r]))
  const current = new Map(now.readings.map((r) => [r.id, r]))
  const changed = new Set(now.readings.filter((r) => !isUnchanged(old.get(r.id), r)).map((r) => r.id))
  const mine: Record<string, Mine> = {}
  const isGone = (r: Reading) => !current.has(r.id)
  const lost = before.readings.filter((r) => isGone(r) && (earlier.mine[r.id]?.kind ?? 'delete') !== 'delete').map(readingTitle)
  /** The readings about which the draft has nothing to say any more. */
  const settled = new Set<string>()

  for (const id of draft.deleted) {
    if (current.has(id) && !changed.has(id)) continue
    settled.add(id)
    if (current.has(id)) mine[id] = { kind: 'delete' }
  }
  for (const [id, input] of updates(draft)) {
    const reading = current.get(id)
    const original = old.get(id)
    if (reading && !changed.has(id)) continue
    settled.add(id)
    if (!reading) {
      if (original && !lost.includes(readingTitle(original))) lost.push(readingTitle(original))
      continue
    }
    if (!holds(reading, input)) mine[id] = { kind: draft.changed[id] ? 'correct' : 'confirm', input: original ? withBothPrices(original, input) : input }
    else if (original && holds(reading, { ...inputOf(original), ...input })) changed.delete(id)
  }

  // A good of a city that wasn't there before may be the one that was added here too.
  const candidates = now.readings.filter((r) => changed.has(r.id) && !mine[r.id])
  let added = draft.added
  for (const exactly of [true, false]) {
    added = added.filter(({ input }) => {
      const at = candidates.findIndex((r) => isOf(r, input) && !isOf(old.get(r.id), input) && (!exactly || holds(r, input)))
      if (at < 0) return true
      const [reading] = candidates.splice(at, 1)
      if (exactly) changed.delete(reading!.id)
      else mine[reading!.id] = { kind: 'correct', input }
      return false
    })
  }

  const time = toLocalInput(now.captured_at)
  const timeChanged = before.captured_at !== now.captured_at
  const isMyTime = draft.capturedAt === time
  const without = <T>(byId: Record<string, T>) => Object.fromEntries(Object.entries(byId).filter(([id]) => !settled.has(id)))
  return {
    draft: {
      changed: without(draft.changed),
      confirmed: without(draft.confirmed),
      deleted: draft.deleted.filter((id) => !settled.has(id)),
      added,
      capturedAt: timeChanged ? null : draft.capturedAt,
    },
    changed,
    capturedAt: timeChanged && !isMyTime,
    mine,
    myTime: timeChanged && !isMyTime ? draft.capturedAt : null,
    added: [...changed].filter((id) => !old.has(id)).length,
    deleted: before.readings.filter((r) => isGone(r) && !draft.deleted.includes(r.id)).length,
    lost,
  }
}

/** All that was changed since the page was loaded, once more was found. */
export const addMeanwhile = (earlier: Meanwhile, { changed, capturedAt, mine, myTime }: Merged): Meanwhile => ({
  changed: new Set([...earlier.changed, ...changed]),
  capturedAt: earlier.capturedAt || capturedAt,
  mine: { ...earlier.mine, ...mine },
  myTime: myTime ?? earlier.myTime,
})

const isOrAre = (names: string[]) => (names.length === 1 ? 'is' : 'are')

/** What someone else did, in a sentence or two. */
function summaryOf({ changed, added, deleted, capturedAt, lost }: Merged): string {
  const counts = ([[changed.size - added, 'changed'], [added, 'added'], [deleted, 'deleted']] as const)
    .filter(([n]) => n > 0)
    .map(([n, what], i) => (i > 0 ? `${n} ${what}` : `${n} ${n === 1 ? 'reading' : 'readings'} ${what}`))
  const parts = [...counts, ...(capturedAt ? ['the capture time changed'] : [])]
  return [
    parts.length > 0 ? `This upload was changed meanwhile: ${parts.join(', ')}.` : 'This upload was changed meanwhile.',
    ...(lost.length > 0 ? [`You had changed ${lost.join(', ')}, which ${isOrAre(lost)} gone.`] : []),
  ].join(' ')
}

/** What to say once changes were refused. Null when they were saved before, and nothing else was changed. */
export function refusedSave(merged: Merged): string | null {
  const left = countChanges(merged.draft) > 0
  const gaveWay = Object.keys(merged.mine).length > 0 || merged.myTime !== null
  const isOnlyPart = gaveWay || merged.lost.length > 0
  if (!left && !isOnlyPart && merged.changed.size === 0 && merged.deleted === 0 && !merged.capturedAt) return null
  return [
    summaryOf(merged),
    ...(gaveWay ? ['Where you changed the same, yours is noted next to it.'] : []),
    ...(left ? [`Your ${isOnlyPart ? 'other ' : ''}changes are not saved yet.`] : isOnlyPart ? [] : ['Your changes are saved.']),
  ].join(' ')
}

/** What to say once deleting the upload was refused. */
export const refusedDelete = (merged: Merged) => `${summaryOf(merged)} It was not deleted.`

function valueText(field: ReadingField, label: string, value: string): string {
  if (field === 'stock' && value === '') return 'stock unknown'
  return `${label.toLowerCase()} ${field === 'price' || field === 'stock' ? formatNumber(Number(value)) : value}`
}

/** What one had wanted for a reading, in a sentence. Null when it is that way. */
export function wishFor(reading: Reading, mine: Mine): string | null {
  if (mine.kind === 'delete') return 'You wanted to delete it.'
  const values = differing(reading, mine.input).map(({ key, label }) => valueText(key, label, mine.input[key]!))
  if (values.length === 0) return null
  return `${mine.kind === 'confirm' ? 'You wanted to confirm' : 'You had entered'} ${values.join(', ')}.`
}
