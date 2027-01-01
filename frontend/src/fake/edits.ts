// Editing an observation of the fake backend: what PATCH /observations/{id}
// accepts, how it checks the values, and what it changes. Like the server, it
// applies a whole change or nothing of it.
import rules from '../../../rules/rules.json'
import type { City, Editor, Item, Problem } from '../api/types'
import type { StoredObservation, StoredReading } from './state'

type Errors = NonNullable<Problem['errors']>

const FIELDS = ['city', 'item', 'price', 'price_pct', 'stock'] as const
type Field = (typeof FIELDS)[number]
type Values = Record<Field, string | number | null>
/** One entry of `readings`: an update or deletion of the reading with the ID, or an addition without one. */
type Entry = Partial<Values> & { id?: string; delete?: true; if_unedited?: true }
interface Patch {
  captured_at?: string
  readings?: Entry[]
}

export type EditAnswer =
  | { status: 200 }
  | { status: 400 | 422; type: string; detail: string; errors: Errors }
  | { status: 409; type: string; detail: string; errors?: Errors }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The ways one entry doesn't have the shape of an update, a deletion or an addition. */
function entryErrors(entry: unknown, pointer: string): Errors {
  if (!isObject(entry)) return [{ pointer, detail: 'Each entry of readings must be an object.' }]
  const errors: Errors = []
  const bad = (field: string, detail: string) => errors.push({ pointer: `${pointer}/${field}`, detail })
  const names = Object.keys(entry)
  const isUpdate = 'id' in entry
  const isDeletion = isUpdate && 'delete' in entry
  if (isUpdate && (typeof entry.id !== 'string' || entry.id === '')) bad('id', 'id must be the ID of a reading.')
  if (isDeletion && entry.delete !== true) bad('delete', 'delete can only be true; leave it out to update the reading.')
  if (isUpdate && names.length < 2) errors.push({ pointer, detail: 'Give the fields to change, or delete: true.' })

  if (isUpdate && 'if_unedited' in entry && entry.if_unedited !== true) {
    bad('if_unedited', 'if_unedited can only be true; leave it out to update the reading in any case.')
  }

  const allowed: string[] = isDeletion ? ['id', 'delete'] : isUpdate ? ['id', ...FIELDS, 'if_unedited'] : [...FIELDS]
  for (const name of names) if (!allowed.includes(name)) bad(name, `${name} isn't allowed here.`)
  const missing = isUpdate ? undefined : FIELDS.find((field) => field !== 'stock' && !(field in entry))
  if (missing) bad(missing, 'An added reading needs city, item, price, price_pct.')
  if (isDeletion) return errors

  for (const field of FIELDS) {
    const value = entry[field]
    if (value === undefined || (field === 'stock' && value === null)) continue
    if (value === null) bad(field, `${field} may not be null.`)
    else if (field === 'city' || field === 'item' ? typeof value !== 'string' : !Number.isInteger(value)) bad(field, `${field} has the wrong type.`)
  }
  return errors
}

/** The ways a body isn't a change. */
function shapeErrors(body: unknown): Errors {
  if (!isObject(body) || (body.captured_at === undefined && body.readings === undefined)) {
    return [{ pointer: '', detail: 'Give captured_at, readings or both.' }]
  }
  const { captured_at, readings } = body
  const errors: Errors = []
  if (captured_at !== undefined && (typeof captured_at !== 'string' || Number.isNaN(Date.parse(captured_at)))) {
    errors.push({ pointer: '/captured_at', detail: 'captured_at must be a date and time.' })
  }
  if (readings === undefined) return errors
  if (!Array.isArray(readings) || readings.length === 0) return [...errors, { pointer: '/readings', detail: 'readings may not be empty.' }]
  return [...errors, ...readings.flatMap((entry, i) => entryErrors(entry, `/readings/${i}`))]
}

/** The ways a reading with these values breaks the rules. `fields`: those involved, the one most likely wrong first. */
function ruleProblems({ city, item, price, price_pct, stock }: Values): { fields: Field[]; detail: string }[] {
  const problems: { fields: Field[]; detail: string }[] = []
  const add = (detail: string, ...fields: Field[]) => problems.push({ fields, detail })
  const { price_pct: pctRange, stock: stockRange } = rules
  const good = rules.items.find((i) => i.name === item)

  if (city === null) add('The reading has no city.', 'city')
  else if (!rules.cities.includes(String(city))) add(`"${city}" isn't a city of the game.`, 'city')
  if (item === null) add('The reading has no good.', 'item')
  else if (!good) add(`"${item}" isn't a good of the game.`, 'item')

  const priceOk = price !== null && Number(price) >= 1
  if (price === null) add('The reading has no price.', 'price')
  else if (!priceOk) add(`The price ${price} isn't a positive number.`, 'price')
  const pctOk = price_pct !== null && Number(price_pct) >= pctRange.min && Number(price_pct) <= pctRange.max
  if (price_pct === null) add('The reading has no percentage.', 'price_pct')
  else if (!pctOk) add(`The percentage ${price_pct} % is outside the plausible ${pctRange.min}–${pctRange.max} %.`, 'price_pct')
  if (priceOk && pctOk && good?.base_price) {
    // At most 0.51 away, in whole numbers as on the server.
    if (100 * Math.abs(100 * Number(price) - Number(price_pct) * good.base_price) > 51 * good.base_price) {
      const shown = Math.round((Number(price) * 100) / good.base_price)
      add(`The price ${price} is ${shown} % of the base price ${good.base_price} of ${item}, not ${price_pct} %.`, 'price', 'price_pct')
    }
  }

  if (stock !== null && stock !== 0 && (Number(stock) < stockRange.min || Number(stock) > stockRange.max)) {
    add(`The stock ${stock} is outside the plausible ${stockRange.min}–${stockRange.max} (0 means sold out).`, 'stock')
  }
  return problems
}

const valuesOf = (reading: StoredReading | undefined) =>
  Object.fromEntries(FIELDS.map((field) => [field, reading?.[field]?.value ?? null])) as Values

/** The values an entry leaves a reading with. */
const merge = (reading: StoredReading | undefined, entry: Entry): Values => {
  const values = valuesOf(reading)
  for (const field of FIELDS) if (entry[field] !== undefined) values[field] = entry[field]
  return values
}

/** The values of a change that break the rules. A problem is at the field that was changed, when several are involved. */
function valueErrors(obs: StoredObservation, { captured_at, readings = [] }: Patch): Errors {
  const errors: Errors = []
  if (captured_at !== undefined) {
    const time = Date.parse(captured_at)
    if (time < Date.UTC(2000, 0, 1) || time > Date.parse(obs.uploaded_at)) {
      const detail = `The capture time must lie between 2000-01-01T00:00:00Z and the upload at ${obs.uploaded_at}.`
      errors.push({ pointer: '/captured_at', detail })
    }
  }
  const seen = new Set<string>()
  readings.forEach((entry, i) => {
    const pointer = `/readings/${i}`
    const reading = obs.readings.find((r) => r.id === entry.id)
    if (entry.id !== undefined) {
      if (!reading) return errors.push({ pointer: `${pointer}/id`, detail: `The observation has no reading "${entry.id}".` })
      if (seen.has(entry.id)) return errors.push({ pointer: `${pointer}/id`, detail: `Reading "${entry.id}" is changed twice.` })
      seen.add(entry.id)
      if (entry.delete) return
    }
    for (const { fields, detail } of ruleProblems(merge(reading, entry))) {
      errors.push({ pointer: `${pointer}/${fields.find((field) => entry[field] !== undefined) ?? fields[0]}`, detail })
    }
  })
  return errors
}

/** A field with a new value, next to what the OCR read. Null when there is neither. */
function withValue<T>(field: { value?: T | null; raw?: string | null; confidence?: number | null; engine?: string | null } | null | undefined, value: T | null) {
  if (value === null && field?.raw == null) return null
  return { raw: null, confidence: null, engine: null, ...field, value }
}

/** A reading with new values. They are valid, so it isn't rejected any more. */
function edit(reading: StoredReading, values: Values, editor: Editor, now: Date): StoredReading {
  return {
    ...reading,
    city: withValue(reading.city, values.city as City),
    item: withValue(reading.item, values.item as Item),
    price: withValue(reading.price, values.price as number),
    price_pct: withValue(reading.price_pct, values.price_pct as number),
    stock: withValue(reading.stock, values.stock as number | null),
    rejected: false,
    reason: null,
    edited_by: editor,
    edited_at: now.toISOString(),
  }
}

function newReading(id: string): StoredReading {
  return { id, city: null, item: null, price: null, price_pct: null, stock: null, screen: null, partial: false, locations: [], warnings: [], rejected: false }
}

/** Corrects, deletes and adds readings of an observation and changes its capture time. */
export function editObservation(obs: StoredObservation, body: unknown, editor: Editor, now: Date): EditAnswer {
  const malformed = shapeErrors(body)
  if (malformed.length > 0) return { status: 400, type: 'bad-request', detail: "The change isn't well-formed.", errors: malformed }
  if (obs.status === 'queued' || obs.status === 'processing') {
    return { status: 409, type: 'conflict', detail: 'The observation is still queued or being processed; edit it once it is done.' }
  }
  const patch = body as Patch
  const edited = (patch.readings ?? []).flatMap(({ id, if_unedited }, i) =>
    if_unedited && obs.readings.some((r) => r.id === id && r.edited_at)
      ? [{ pointer: `/readings/${i}`, detail: `Somebody has edited the reading "${id}" already.` }]
      : [],
  )
  if (edited.length > 0) return { status: 409, type: 'reading-edited', detail: 'Somebody has edited a reading meanwhile; nothing was changed.', errors: edited }
  const invalid = valueErrors(obs, patch)
  if (invalid.length > 0) return { status: 422, type: 'validation', detail: 'Some values fail the rules; nothing was changed.', errors: invalid }

  for (const entry of patch.readings ?? []) {
    if (entry.delete) {
      obs.readings = obs.readings.filter((r) => r.id !== entry.id)
    } else if (entry.id !== undefined) {
      obs.readings = obs.readings.map((r) => (r.id === entry.id ? edit(r, merge(r, entry), editor, now) : r))
    } else {
      obs.added = (obs.added ?? 0) + 1
      const added = newReading(`a_${String(obs.added).padStart(2, '0')}`)
      obs.readings = [...obs.readings, edit(added, merge(undefined, entry), editor, now)]
    }
  }
  if (patch.captured_at !== undefined) obs.captured_at = new Date(patch.captured_at).toISOString()
  return { status: 200 }
}
